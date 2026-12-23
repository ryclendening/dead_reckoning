import { MapAnchorTracker, type MapAnchor } from './MapAnchor'
import { AaaSlide } from './AaaSlide'
import { useProtectGesture, WAYPOINT_HEIGHT, WAYPOINT_HIT_RADIUS } from './useProtectGesture'
import { debriefMapSites } from '../game/debriefMap'
import { DebriefMapOverlay, type DebriefFocus } from './DebriefMapOverlay'
import { flightLineLayer } from './flightRenderLayers'
import { coverageSurveyFor, enemyAssetAtReport, reportedEnemyAsset, sameSitePosition } from '../game/defenseIntel'
import { UnitCard3D } from './UnitCard3D'
import { GroundSiteLabels } from './GroundSiteLabel'
import { FighterAirframe } from './FighterAirframe'
import { WeaponEffectVisual } from './WeaponEffectVisual'
import { GroundDamageEffect, GroundScorch } from './GroundDamageEffect'
import { groundDamageAt, type GroundDamageVisual } from './groundDamagePresentation'
import { circleUnionPaths } from './circleUnion'
import { DogfightWake } from './DogfightWake'
import { TerrainRelief, useTerrainRelief } from './TerrainRelief'
import { aircraftCardData, assetCardData, flightActivityLabel, usesCompactUnitCards } from '../game/unitCards'
import { samStatusForPhase, SAM_MISSILES_PER_ROUND } from '../game/airDefense'
import { defenseProfile, effectiveDefenseProfile, isOperationalSite, radarRange, type CoverageCircle, type EffectiveDefenseProfile } from '../game/equipmentRules'
import { formatDefenseRange } from './DefenseSiteDetails'
import { createContext, memo, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber'
import { Billboard, Html, Line, MapControls, Text } from '@react-three/drei'
import * as THREE from 'three'
import type { MapControls as MapControlsImpl } from 'three-stdlib'
import { effectiveSensorRange, EXECUTION_SECONDS } from '../game/engine'
import { contactProjectionAt, observedGroundSiteIdsAt, projectEnemyGroundSite, projectGroundAssetAt, projectFriendlyUnitAt, projectHostileUnitAt, sampleUnitTrackForRender, unitTrackFor, type HostileUnitProjection } from '../game/executionProjection'
import { axialToPoint, HEX_RADIUS, snapToHex } from '../game/hex'
import { deriveFogMaskSize, MAPPED_RADIUS, updateLiveFogMask, updatePersistentFogMask } from '../game/fog'
import { fighterEngagementPresentationAt, openingPositionCuesAt, type OpeningPositionCue } from '../game/engagementPresentation'
import { deriveFlightGlyph } from '../game/flightGlyph'
import { AirfieldAircraft, type PhoneRoster } from './AirfieldAircraft'
import { FighterOrderOverlay, PATROL_ROUTE_COLOR, ProtectArea } from './FighterOrderOverlay'
import { cameraPresentationForPhase, commandMapFitZoomForBounds } from '../game/cameraPresentation'
import { FOB_PLACEMENT_MAX_TERRITORY_GAP } from '../game/economy'
import { friendlyTerritoryForAssets, territoryBounds, territoryRegions } from '../game/territory'
import { MAX_RECOVERY_WAYPOINTS, nearbyRecoveryFob, recoveryPath, transitDestination } from '../game/forwardBasing'
import type { ActiveDogfightPresentation, Asset, BoundarySegment, CombatEvent, CombatSequence, ConstructibleAssetKind, EnemyFlight, FriendlyTerritory, Phase, Point, ReinforcementCall, RoundResult, Squadron, TerrainMap, UnitFrame, UnitTrack, WorldBounds } from '../game/types'
import { advanceFrameClock, createFrameClock, type FrameClock } from '../game/frameClock'
import { identifiedAircraftType } from '../game/contactTracks'
import { groundAttackDamage, groundAttackProfile, groundAttackStrength } from '../game/strikeRules'
import { aircraftModel, aircraftSilhouetteAtScale, reinforcementSilhouetteMaterial } from './aircraftModels'
import { groundSiteMaterial, radarBase, radarPanel, runwayHeading, runwayModels, samModel } from './groundModels'
import type { MapObservation } from '../game/fog'
import { dogfightFlightAt, dogfightPose, dogfightShot, flightHeight, formationSlots, type DogfightFlight } from './dogfightMotion'
import { headingAngle, sampledBank, weaponDisplay, weaponVisibleAt } from './graphicsPresentation'

const friendly='#55d6df', amber='#d99a25', hostile='#de4f3f'
const EMPTY_MAP_OBSERVATIONS:MapObservation[]=[]
const PLANNING_DPR:[number,number]=[1,1.5]
const AircraftSilhouette=createContext(true)
const airLossTitles=new Set(['AIRCRAFT LOST','PURSUIT LOSS','ENEMY AIRCRAFT LOST','FIGHTER FORMATION LOST','OPENING-FIRE KILL','RECON DESTROYED'])
const airDamageTitles=new Set(['DAMAGE REPORTED','OVEREXTENSION DAMAGE'])
const to3=(p:Point,y=.13):[number,number,number]=>[p[0],y,p[1]]
const groundPlane=new THREE.Plane(new THREE.Vector3(0,1,0),0)
const flightCurve=(route:Point[],altitude:number)=>{const points=route.map(p=>new THREE.Vector3(p[0],altitude,p[1]));const path=new THREE.CurvePath<THREE.Vector3>();for(let index=1;index<points.length;index++)path.add(new THREE.LineCurve3(points[index-1],points[index]));return path}
const flightPoint=(curve:THREE.CurvePath<THREE.Vector3>,progress:number)=>{const normalized=Math.min(.999,Math.max(0,progress));const point=curve.getPointAt(normalized);const altitude=Math.min(1,normalized/.055,(1-normalized)/.085);point.y=.15+.45*Math.max(0,altitude);return point}
const boundsCenter=(bounds:WorldBounds):Point=>[(bounds.minX+bounds.maxX)/2,(bounds.minZ+bounds.maxZ)/2]
const boundsWidth=(bounds:WorldBounds)=>bounds.maxX-bounds.minX
const boundsDepth=(bounds:WorldBounds)=>bounds.maxZ-bounds.minZ
const expandBounds=(bounds:WorldBounds,margin:number):WorldBounds=>({minX:bounds.minX-margin,maxX:bounds.maxX+margin,minZ:bounds.minZ-margin,maxZ:bounds.maxZ+margin})

function anchorCameraViewport(camera:THREE.OrthographicCamera,width:number,height:number,referenceHeight:number){
  const offset=(referenceHeight-height)/(2*camera.zoom)
  const left=-width/2,right=width/2,top=height/2+offset,bottom=-height/2+offset
  if(camera.left===left&&camera.right===right&&camera.top===top&&camera.bottom===bottom)return
  camera.left=left;camera.right=right;camera.top=top;camera.bottom=bottom
  camera.updateProjectionMatrix()
}

export type CameraPoseSnapshot={target:[number,number,number];zoom:number;viewportWidth:number;viewportHeight:number;lastFocus?:Point;focusInitialized?:boolean;lastFocusRequest?:number;lastFollowKey?:string}

function CameraRig({phase,friendlyTerritory,planningBounds,presentationBounds,focusPoint,focusRequestKey=0,focusZoom,followKey,poseMemory}:{phase:Phase;friendlyTerritory:FriendlyTerritory;planningBounds:WorldBounds;presentationBounds:WorldBounds;focusPoint?:Point;focusRequestKey?:number;focusZoom?:number;followKey?:string;poseMemory:{current:CameraPoseSnapshot|undefined}}){
  const {camera,size}=useThree(),controls=useRef<MapControlsImpl>(null),focusDestination=useRef<Point|undefined>(undefined),focusPending=useRef(false),initialized=useRef(false)
  const {width:viewportWidth,height:viewportHeight}=size
  useEffect(()=>{const control=controls.current;if(!control)return;const cancelFocus=()=>{focusPending.current=false};control.addEventListener('start',cancelFocus);return()=>control.removeEventListener('start',cancelFocus)},[])
  const presentation=cameraPresentationForPhase(phase)
  const overviewZoom=Math.min(viewportHeight/presentation.worldHeight,phase==='plan'?viewportWidth/12:Infinity)
  const commandBounds=useMemo(()=>territoryBounds(friendlyTerritory),[friendlyTerritory])
  const commandBoundsRef=useRef(commandBounds)
  commandBoundsRef.current=commandBounds
  const commandTarget=useMemo(()=>boundsCenter(commandBounds),[commandBounds])
  const target= presentation.kind==='command-map' ? commandTarget : friendlyTerritory.center
  const targetX=target[0],targetZ=target[1]
  // Drawers resize the canvas, but must not change which views are legal.
  const limitHeight=Math.max(viewportHeight,poseMemory.current?.viewportWidth===viewportWidth?poseMemory.current.viewportHeight:0)
  const minimumZoom=useMemo(()=>Math.max(viewportWidth/Math.max(1,boundsWidth(presentationBounds)-2),limitHeight/Math.max(1,boundsDepth(presentationBounds)-2)),[presentationBounds,limitHeight,viewportWidth])
  const maximumZoom=Math.max(64,minimumZoom*1.5,viewportHeight/presentation.followWorldHeight)
  useEffect(()=>{
    const remembered=poseMemory.current
    if(remembered?.focusInitialized&&remembered.lastFocusRequest===focusRequestKey&&remembered.lastFocus?.[0]===focusPoint?.[0]&&remembered.lastFocus?.[1]===focusPoint?.[1])return
    if(focusRequestKey>0&&remembered?.lastFocusRequest!==focusRequestKey){const c=camera as THREE.OrthographicCamera;c.zoom=Math.min(maximumZoom,Math.max(minimumZoom,focusZoom??overviewZoom));c.updateProjectionMatrix()}
    const destination=focusPoint?[...focusPoint] as Point:undefined
    if(remembered){remembered.lastFocus=destination;remembered.lastFocusRequest=focusRequestKey;remembered.focusInitialized=true}
    focusDestination.current=destination
    focusPending.current=Boolean(destination)
  },[camera,focusPoint?.[0],focusPoint?.[1],focusRequestKey,focusZoom,minimumZoom,maximumZoom,overviewZoom,poseMemory])
  const needsInitialization=poseMemory.current===undefined
  useLayoutEffect(()=>{
    const c=camera as THREE.OrthographicCamera,control=controls.current
    if(!control||viewportWidth<=0||viewportHeight<=0)return
    const remembered=poseMemory.current,{offset,up}=presentation
    const anchor=remembered?.target??[targetX,0,targetZ]
    c.up.set(...up)
    c.position.set(anchor[0]+offset[0],anchor[1]+offset[1],anchor[2]+offset[2])
    c.lookAt(anchor[0],anchor[1],anchor[2])
    c.zoom=Math.min(maximumZoom,Math.max(minimumZoom,remembered?.zoom??(presentation.kind==='command-map'?commandMapFitZoomForBounds({width:viewportWidth,height:viewportHeight},commandBoundsRef.current,minimumZoom,maximumZoom):overviewZoom)))
    c.updateProjectionMatrix()
    control.target.set(anchor[0],anchor[1],anchor[2])
    control.update()
    poseMemory.current={...poseMemory.current,target:[control.target.x,control.target.y,control.target.z],zoom:c.zoom,viewportWidth,viewportHeight:limitHeight}
    initialized.current=true
  },[camera,presentation,poseMemory,minimumZoom,maximumZoom,needsInitialization,overviewZoom])
  useLayoutEffect(()=>{
    // Adapt drawers crop the bottom of the view rather than recentering it.
    anchorCameraViewport(camera as THREE.OrthographicCamera,viewportWidth,viewportHeight,phase==='adapt'?limitHeight:viewportHeight)
  },[camera,phase,viewportWidth,viewportHeight,limitHeight])
  useEffect(()=>{
    const remembered=poseMemory.current,previous=remembered?.lastFollowKey
    if(remembered)remembered.lastFollowKey=followKey
    if(!followKey||followKey===previous||presentation.kind==='command-map')return
    const c=camera as THREE.OrthographicCamera
    c.zoom=Math.min(maximumZoom,Math.max(minimumZoom,viewportHeight/presentation.followWorldHeight))
    c.updateProjectionMatrix()
  },[camera,followKey,minimumZoom,maximumZoom,presentation,viewportHeight,poseMemory])
  useFrame((_,delta)=>{const c=camera as THREE.OrthographicCamera,control=controls.current;if(!control||!initialized.current)return;if(focusPending.current&&focusDestination.current){const desired=new THREE.Vector3(focusDestination.current[0],0,focusDestination.current[1]),offset=desired.sub(control.target),distanceSq=offset.lengthSq(),shift=offset.multiplyScalar(distanceSq<.0004?1:Math.min(1,delta*5));control.target.add(shift);c.position.add(shift);if(distanceSq<.0004)focusPending.current=false}const halfWidth=size.width/(2*c.zoom),halfDepth=limitHeight/(2*c.zoom),padding=.75,safeMinX=presentationBounds.minX+halfWidth+padding,safeMaxX=presentationBounds.maxX-halfWidth-padding,safeMinZ=presentationBounds.minZ+halfDepth+padding,safeMaxZ=presentationBounds.maxZ-halfDepth-padding,minX=Math.max(planningBounds.minX,Math.min(safeMinX,safeMaxX)),maxX=Math.min(planningBounds.maxX,Math.max(safeMinX,safeMaxX)),minZ=Math.max(planningBounds.minZ,Math.min(safeMinZ,safeMaxZ)),maxZ=Math.min(planningBounds.maxZ,Math.max(safeMinZ,safeMaxZ)),nextX=minX<=maxX?THREE.MathUtils.clamp(control.target.x,minX,maxX):(presentationBounds.minX+presentationBounds.maxX)/2,nextZ=minZ<=maxZ?THREE.MathUtils.clamp(control.target.z,minZ,maxZ):(presentationBounds.minZ+presentationBounds.maxZ)/2,shift=new THREE.Vector3(nextX-control.target.x,0,nextZ-control.target.z);if(shift.lengthSq()>0){control.target.add(shift);c.position.add(shift)}control.update();anchorCameraViewport(c,viewportWidth,viewportHeight,phase==='adapt'?limitHeight:viewportHeight);poseMemory.current={...poseMemory.current,target:[control.target.x,control.target.y,control.target.z],zoom:c.zoom,viewportWidth,viewportHeight:limitHeight}})
  return <MapControls ref={controls} makeDefault enableRotate={false} enableDamping dampingFactor={.12} screenSpacePanning minZoom={minimumZoom} maxZoom={maximumZoom} mouseButtons={{LEFT:THREE.MOUSE.PAN,MIDDLE:THREE.MOUSE.DOLLY,RIGHT:THREE.MOUSE.PAN}} touches={{ONE:THREE.TOUCH.PAN,TWO:THREE.TOUCH.DOLLY_PAN}}/>
}

function HexOverlay({opacity,bounds,isValid,color}:{opacity:number;bounds:WorldBounds;isValid?:(point:Point)=>boolean;color:string}){
  const geometry=useMemo(()=>{const vertices:number[]=[];const extent=Math.max(Math.abs(bounds.minX),Math.abs(bounds.maxX),Math.abs(bounds.minZ),Math.abs(bounds.maxZ)),limit=Math.ceil(extent/HEX_RADIUS)+5;for(let r=-limit;r<=limit;r++){for(let q=-limit;q<=limit;q++){const [x,z]=axialToPoint(q,r);if(x<bounds.minX||x>bounds.maxX||z<bounds.minZ||z>bounds.maxZ||isValid&&!isValid([x,z]))continue;for(let edge=0;edge<6;edge++){const a=Math.PI/6+edge*Math.PI/3,b=Math.PI/6+(edge+1)*Math.PI/3;vertices.push(x+Math.cos(a)*HEX_RADIUS,.075,z+Math.sin(a)*HEX_RADIUS,x+Math.cos(b)*HEX_RADIUS,.075,z+Math.sin(b)*HEX_RADIUS)}}}return new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(vertices,3))},[bounds,isValid])
  useEffect(()=>()=>geometry.dispose(),[geometry])
  return <lineSegments geometry={geometry}><lineBasicMaterial color={color} transparent opacity={opacity} depthWrite={false}/></lineSegments>
}

function PlacementHex({position,placed}:{position:Point;placed:boolean}){
  const outline=useMemo(()=>Array.from({length:7},(_,i)=>{const a=Math.PI/6+i*Math.PI/3;return [Math.cos(a)*HEX_RADIUS,.1,Math.sin(a)*HEX_RADIUS] as [number,number,number]}),[])
  const color=placed?'#85d989':'#f1c65b'
  return <group position={to3(position,.02)}><mesh rotation={[-Math.PI/2,0,Math.PI/6]}><circleGeometry args={[HEX_RADIUS*.88,6]}/><meshBasicMaterial color={color} transparent opacity={.13} depthWrite={false}/></mesh><Line points={outline} color={color} opacity={.95} transparent lineWidth={2}/></group>
}

function RouteWaypoint({position,index,selected,onSelect,onMove,release=false,returnLeg=false,protectHandle=false}:{position:Point;index:number|string;selected:boolean;onSelect:()=>void;onMove:(point:Point)=>boolean|void;release?:boolean;returnLeg?:boolean;protectHandle?:boolean}){
  const [preview,setPreview]=useState(position)
  const pointer=useRef<{id:number;x:number;y:number;dragging:boolean}|undefined>(undefined)
  useEffect(()=>setPreview(position),[position])
  const eventPoint=(event:ThreeEvent<PointerEvent>)=>{const hit=event.ray.intersectPlane(groundPlane,new THREE.Vector3());return hit?[hit.x,hit.z] as Point:undefined}
  const pointerDown=(event:ThreeEvent<PointerEvent>)=>{event.stopPropagation();pointer.current={id:event.pointerId,x:event.nativeEvent.clientX,y:event.nativeEvent.clientY,dragging:false};(event.nativeEvent.target as Element|null)?.setPointerCapture(event.pointerId)}
  const pointerMove=(event:ThreeEvent<PointerEvent>)=>{const active=pointer.current;if(!active||active.id!==event.pointerId)return;event.stopPropagation();if(Math.hypot(event.nativeEvent.clientX-active.x,event.nativeEvent.clientY-active.y)>4)active.dragging=true;if(active.dragging){const point=eventPoint(event);if(point)setPreview(point)}}
  const pointerUp=(event:ThreeEvent<PointerEvent>)=>{const active=pointer.current;if(!active||active.id!==event.pointerId)return;event.stopPropagation();pointer.current=undefined;(event.nativeEvent.target as Element|null)?.releasePointerCapture(event.pointerId);if(!active.dragging){onSelect();return}const point=eventPoint(event);if(!point||onMove(point)===false){setPreview(position);return}setPreview(point)}
  const pointerCancel=(event:ThreeEvent<PointerEvent>)=>{if(pointer.current?.id!==event.pointerId)return;event.stopPropagation();pointer.current=undefined;setPreview(position)}
  const edge=release?'#f1c65b':returnLeg?'#d4b4ff':'#72e8df'
  const fill=release?'#392d18':returnLeg?'#2b1e40':'#142a28'
  const radius=release?.43:.32
  return <group position={[preview[0],WAYPOINT_HEIGHT,preview[1]]}>
    <mesh rotation={[-Math.PI/2,0,0]}
      onPointerDown={protectHandle?undefined:pointerDown} onPointerMove={protectHandle?undefined:pointerMove}
      onPointerUp={protectHandle?undefined:pointerUp} onPointerCancel={protectHandle?undefined:pointerCancel}
      onClick={event=>{event.stopPropagation();if(protectHandle&&event.delta<=8)onSelect()}}>
      <circleGeometry args={[WAYPOINT_HIT_RADIUS,32]}/><meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide}/>
    </mesh>
    {selected?<Ring radius={radius+.07} color="#f5fff7" opacity={.95} dashed={false}/>:null}
    <mesh rotation={[-Math.PI/2,0,0]} renderOrder={12}><ringGeometry args={[release?.31:.23,radius,24]}/><meshBasicMaterial color={edge} transparent depthTest={false} depthWrite={false}/></mesh>
    <mesh rotation={[-Math.PI/2,0,0]} renderOrder={12}><circleGeometry args={[release?.29:selected?.26:.22,24]}/><meshBasicMaterial color={fill} transparent depthTest={false} depthWrite={false}/></mesh>
    <Text position={[0,.012,0]} rotation={[-Math.PI/2,0,0]} fontSize={release?.22:selected?.19:.16} color="#e9fff8" anchorX="center" anchorY="middle" renderOrder={13} material-depthTest={false}>{index}</Text>
  </group>
}

const fogVertexShader=`
uniform vec4 uWorldBounds;
varying vec2 vUv;
void main(){
  vUv=vec2((position.x-uWorldBounds.x)/(uWorldBounds.y-uWorldBounds.x),
    (uWorldBounds.w-position.z)/(uWorldBounds.w-uWorldBounds.z));
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
}`
const fogFragmentShader=`uniform sampler2D uPersistentMask;uniform sampler2D uLiveMask;uniform vec4 uWorldBounds;varying vec2 vUv;
float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float valueNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);float a=hash21(i),b=hash21(i+vec2(1.0,0.0)),c=hash21(i+vec2(0.0,1.0)),d=hash21(i+vec2(1.0,1.0));return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}
void main(){
  float persistent=texture2D(uPersistentMask,vUv).r;
  float live=texture2D(uLiveMask,vUv).r;
  float surveyed=smoothstep(0.0,0.6,persistent);
  float clearArea=max(smoothstep(0.0,0.9,live),smoothstep(0.6,0.98,persistent));
  vec2 world=vec2(mix(uWorldBounds.x,uWorldBounds.y,vUv.x),mix(uWorldBounds.w,uWorldBounds.z,vUv.y));
  float cloud=0.72*valueNoise(world*0.33)+0.28*valueNoise(world*1.1);
  // Keep the uncharted shroud translucent so ridgelines and coasts still read.
  float uncharted=0.60+(cloud-0.5)*0.19;
  float surveyedShade=0.21+(cloud-0.5)*0.05;
  // Keep live observations clear enough to read while retaining a faint cool
  // veil, which avoids a bright daylight-looking patch beneath an aircraft.
  float alpha=mix(mix(uncharted,surveyedShade,surveyed),0.12,clearArea);
  vec3 mist=mix(vec3(0.036,0.062,0.082),vec3(0.13,0.18,0.21),cloud);
  gl_FragColor=vec4(mist,alpha);
}`
const makeFogTexture=(data:Uint8Array,width:number,height:number)=>{const texture=new THREE.DataTexture(data,width,height,THREE.RedFormat,THREE.UnsignedByteType);texture.minFilter=THREE.LinearFilter;texture.magFilter=THREE.LinearFilter;texture.wrapS=THREE.ClampToEdgeWrapping;texture.wrapT=THREE.ClampToEdgeWrapping;texture.generateMipmaps=false;return texture}
const FogOfWar=memo(function FogOfWar({geometry,mappedAreas,observations,presentationBounds,friendlyTerritory}:{geometry:THREE.BufferGeometry;mappedAreas:Point[];observations:MapObservation[];presentationBounds:WorldBounds;friendlyTerritory:FriendlyTerritory}){
  const size=useMemo(()=>deriveFogMaskSize(presentationBounds),[presentationBounds])
  const persistentData=useMemo(()=>new Uint8Array(size.width*size.height),[size.height,size.width])
  const liveData=useMemo(()=>new Uint8Array(size.width*size.height),[size.height,size.width])
  const persistentTexture=useMemo(()=>makeFogTexture(persistentData,size.width,size.height),[persistentData,size.height,size.width])
  const liveTexture=useMemo(()=>makeFogTexture(liveData,size.width,size.height),[liveData,size.height,size.width])
  const persistentMask=useRef<{texture:THREE.DataTexture;bounds:WorldBounds;areas:Point[];territory:string}|undefined>(undefined)
  const lastLiveUpdate=useRef<{observations:MapObservation[];texture:THREE.DataTexture;bounds:WorldBounds;time:number}|undefined>(undefined)
  useLayoutEffect(()=>{
    // PvP ground projections can rebuild the territory object without moving its edges.
    const territory=territoryRegions(friendlyTerritory).map(region=>[...region.center,region.radius].join(',')).join(';')
    const last=persistentMask.current
    if(last?.texture===persistentTexture&&last.bounds===presentationBounds&&last.areas===mappedAreas&&last.territory===territory)return
    updatePersistentFogMask({...size,mappedAreas,observations:EMPTY_MAP_OBSERVATIONS,presentationBounds,friendlyTerritory},persistentData)
    persistentTexture.needsUpdate=true
    persistentMask.current={texture:persistentTexture,bounds:presentationBounds,areas:mappedAreas,territory}
  },[friendlyTerritory,mappedAreas,persistentData,persistentTexture,presentationBounds,size])
  useFrame(({clock})=>{
    const last=lastLiveUpdate.current
    const sameGrid=last?.texture===liveTexture&&last.bounds===presentationBounds
    if(sameGrid&&(last.observations===observations||clock.elapsedTime-last.time<.05))return
    updateLiveFogMask({...size,mappedAreas:[],observations,presentationBounds,friendlyTerritory},liveData)
    liveTexture.needsUpdate=true
    lastLiveUpdate.current={observations,texture:liveTexture,bounds:presentationBounds,time:clock.elapsedTime}
  })
  useEffect(()=>()=>{persistentTexture.dispose();liveTexture.dispose()},[persistentTexture,liveTexture])
  const uniforms=useMemo(()=>({uPersistentMask:{value:persistentTexture},uLiveMask:{value:liveTexture},uWorldBounds:{value:new THREE.Vector4(presentationBounds.minX,presentationBounds.maxX,presentationBounds.minZ,presentationBounds.maxZ)}}),[liveTexture,persistentTexture,presentationBounds])
  return <mesh geometry={geometry} renderOrder={-8}>
    <shaderMaterial transparent depthWrite={false} depthTest polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} toneMapped={false} uniforms={uniforms} vertexShader={fogVertexShader} fragmentShader={fogFragmentShader}/>
  </mesh>
})


// Decorative geometry should not pick a site that sits behind it.
const ignoreRaycast = () => {}

const sensorSweepVertexShader = `
varying vec2 vMapPosition;
void main() {
  vMapPosition = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

const sensorSweepFragmentShader = `
uniform vec2 uCenter;
uniform float uRadius;
uniform float uSweepAngle;
uniform float uSweepAmount;
varying vec2 vMapPosition;
void main() {
  vec2 offset = (vMapPosition - uCenter) / uRadius;
  float range = length(offset);
  float pixel = clamp(fwidth(range), 0.003, 0.035);
  if (range >= 1.0) discard;

  const float pi = 3.14159265;
  float angle = atan(offset.y, offset.x + 0.00001);
  float behind = mod(uSweepAngle - angle + pi, 2.0 * pi) - pi;
  float fan = smoothstep(-0.10, 0.03, behind)
    * (1.0 - smoothstep(0.28, 1.65, behind));
  float beam = exp(-abs(behind - 0.03) * 22.0);
  float sweep = fan * uSweepAmount * smoothstep(0.015, 0.17, range);

  float antialias = 1.0 - smoothstep(1.0 - pixel, 1.0, range);
  float base = 0.075 * (1.0 - smoothstep(0.53, 1.0, range));
  float lip = smoothstep(1.0 - 2.5 * pixel, 1.0 - pixel, range);
  float markAngle = abs(mod(angle + pi / 4.0, pi / 2.0) - pi / 4.0);
  float tick = smoothstep(0.92, 0.95, range)
    * (1.0 - smoothstep(0.013, 0.013 + pixel, markAngle));

  float highlight = max(tick * 0.50, sweep * max(beam, lip));
  vec3 green = mix(vec3(0.24, 0.68, 0.43), vec3(0.68, 1.0, 0.82), highlight);
  float opacity = base + sweep * (0.19 + 0.19 * beam + 0.20 * lip) + tick * 0.21;
  gl_FragColor = vec4(green, antialias * opacity);
}`

const SENSOR_SWEEP_SECONDS = 7.5

function TrackedSensorSweep({ geometry, radius, frame, track, seconds, sceneClock }: {
  geometry: THREE.BufferGeometry
  radius: number
  frame: UnitFrame
  track?: UnitTrack
  seconds: number
  sceneClock: FrameClock
}) {
  const material = useRef<THREE.ShaderMaterial>(null)
  const elapsed = useRef(0)
  const startAngle = useRef(Math.atan2(frame.facing[1] - frame.position[1], frame.facing[0] - frame.position[0]))
  const [reduceMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const uniforms = useMemo(() => ({
    uCenter: { value: new THREE.Vector2() },
    uRadius: { value: 1 },
    uSweepAngle: { value: 0 },
    uSweepAmount: { value: 0 },
  }), [])

  useFrame((_, delta) => {
    if (!material.current) return
    const sample = sampleUnitTrackForRender(track, sceneClock.time, seconds) ?? frame
    elapsed.current = (elapsed.current + delta) % SENSOR_SWEEP_SECONDS
    // Update the live material's uniforms. Fiber copies the supplied uniform records.
    const live = material.current.uniforms
    live.uCenter.value.set(...sample.position)
    live.uRadius.value = radius
    live.uSweepAngle.value = startAngle.current + elapsed.current / SENSOR_SWEEP_SECONDS * Math.PI * 2
    live.uSweepAmount.value = reduceMotion ? 0 : 1
  })

  return <mesh geometry={geometry} renderOrder={-7} raycast={ignoreRaycast}>
    <shaderMaterial ref={material} uniforms={uniforms} transparent depthWrite={false}
      polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} toneMapped={false}
      vertexShader={sensorSweepVertexShader} fragmentShader={sensorSweepFragmentShader}/>
  </mesh>
}

function Runway({asset,enemy=false,selected=false,onSelect}:{asset:Asset;enemy?:boolean;selected?:boolean;onSelect?:()=>void}){
  const forward=asset.kind==='fob'
  const model=asset.kind==='base'?runwayModels.base:forward?runwayModels.fob:runwayModels.decoy
  return <group position={to3(asset.position,.14)} rotation={[0,runwayHeading,0]} onPointerDown={event=>{if(onSelect)event.stopPropagation()}} onClick={event=>{event.stopPropagation();onSelect?.()}}>
    {selected?<mesh position={[0,.01,0]} rotation={[-Math.PI/2,0,0]} raycast={ignoreRaycast}><ringGeometry args={[forward?.62:.78,forward?.7:.86,32]}/><meshBasicMaterial color="#7ceaf0" depthTest={false}/></mesh>:null}
    <mesh geometry={model} material={groundSiteMaterial(enemy,isOperationalSite(asset))} castShadow dispose={null}/>
  </group>
}

function ConstructionPlacementGhost({position,valid,kind}:{position:Point;valid:boolean;kind:ConstructibleAssetKind}){
  const color=valid?'#7ceaf0':'#de4f3f'
  return <group position={to3(position,.2)} rotation={[0,.2,0]}>
    {kind==='fob'||kind==='decoy'?<mesh><boxGeometry args={[kind==='fob'?1.35:2,.08,kind==='fob' ? .38 : .5]}/><meshBasicMaterial color={color} transparent opacity={.58} depthTest={false}/></mesh>:<mesh position={[0,.18,0]}><cylinderGeometry args={[kind==='sam' ? .28 : .22,.36,.36,6]}/><meshBasicMaterial color={color} transparent opacity={.58} depthTest={false}/></mesh>}
    <mesh position={[0,.01,0]} rotation={[-Math.PI/2,0,0]}><ringGeometry args={[.7,.78,32]}/><meshBasicMaterial color={color} transparent opacity={.9} depthTest={false}/></mesh>
    <Text position={[0,.52,0]} fontSize={.2} color={color} anchorX="center" outlineWidth={.012} outlineColor="#080a08">{valid?`VALID ${kind.toUpperCase()} SITE`:'INVALID SITE'}</Text>
  </group>
}

function Radar({asset,executing,enemy,selected=false,onSelect}:{asset:Asset;executing:boolean;enemy:boolean;selected?:boolean;onSelect?:()=>void}){
  const panel=useRef<THREE.Mesh>(null)
  const operational=isOperationalSite(asset)
  const material=groundSiteMaterial(enemy,operational)
  useFrame((_,delta)=>{if(executing&&operational&&panel.current)panel.current.rotation.y+=delta*.65})
  return <group position={to3(asset.position,.15)} onClick={event=>{event.stopPropagation();onSelect?.()}}>
    <SiteSelectionRing selected={selected}/>
    <mesh geometry={radarBase} material={material} castShadow dispose={null}/>
    <mesh ref={panel} geometry={radarPanel} material={material} position={[0,.64,0]} castShadow dispose={null}/>
  </group>
}

function Ring({radius,color,opacity=.32,dashSize=.18,gapSize=.12,lineWidth=1,dashed=true}:{radius:number,color:string,opacity?:number,dashSize?:number,gapSize?:number,lineWidth?:number,dashed?:boolean}){
  const pts=useMemo(()=>Array.from({length:49},(_,i)=>{const a=i/48*Math.PI*2;return [Math.cos(a)*radius,.07,Math.sin(a)*radius] as [number,number,number]}),[radius])
  return dashed?<Line points={pts} color={color} transparent opacity={opacity} dashed dashSize={dashSize} gapSize={gapSize} lineWidth={lineWidth} depthTest={false}/>:<Line points={pts} color={color} transparent opacity={opacity} lineWidth={lineWidth} depthTest={false}/>
}

function TerritoryOverlay({territory,showBorders,showFobPlacementReach=false}:{territory:FriendlyTerritory;showBorders:boolean;showFobPlacementReach?:boolean}){
  const regions=useMemo(()=>territoryRegions(territory),[territory])
  const forwardRegions=useMemo(()=>regions.filter(region=>region.kind==='fob'),[regions])
  const outlines=useMemo(()=>showBorders?circleUnionPaths(regions.map(({center,radius})=>({position:center,radius}))):[],[regions,showBorders])
  return <group renderOrder={6}>
    {showFobPlacementReach?regions.map(region=><group key={`${region.id}-fob-placement-reach`} position={to3(region.center,0)}><Ring radius={region.radius+FOB_PLACEMENT_MAX_TERRITORY_GAP} color="#f1c65b" opacity={.68} dashSize={.3} gapSize={.2} lineWidth={1.5}/></group>):null}
    {showBorders&&forwardRegions.map(region=><mesh key={region.id} position={to3(region.center,.102)} rotation={[-Math.PI/2,0,0]} raycast={ignoreRaycast}><circleGeometry args={[region.radius,64]}/><meshBasicMaterial color="#7bdc9b" transparent opacity={.1} depthTest={false} depthWrite={false}/></mesh>)}
    {outlines.map((points,index)=><Line key={index} points={points.map(point=>to3(point,.118))} color="#ded3b6" transparent opacity={.8} dashed dashSize={.24} gapSize={.12} lineWidth={1.5} depthTest={false} depthWrite={false} raycast={ignoreRaycast}/>)}
    {showBorders&&regions.map(region=><Text key={`${region.id}-label`} position={to3([region.center[0],region.center[1]-region.radius*.68],.14)} rotation={[-Math.PI/2,0,0]} fontSize={.21} color="#ded3b6" anchorX="center" outlineWidth={.025} outlineColor="#101611" raycast={ignoreRaycast}>{region.kind==='home'?'HOME TERRITORY':'FOB INFLUENCE'}</Text>)}
  </group>
}

function DefenseRangeLabel({radius,color,children}:{radius:number;color:string;children:string}){
  return <Text position={[0,.14,-radius-.22]} rotation={[-Math.PI/2,0,0]} fontSize={.19} color={color} outlineWidth={.015} outlineColor="#0b1816">{children}</Text>
}

function RadarCoverage({asset,preview}:{asset:Asset;preview:boolean}){
  const radius=radarRange(asset)
  const color='#75cfff'
  const label=preview?'PREVIEW · RADAR SCAN':'RADAR SCAN'
  return <group position={to3(asset.position,.1)} renderOrder={8}>
    <Ring radius={radius} color={color} opacity={.85} dashSize={.4} gapSize={.23} lineWidth={1.5}/>
    <DefenseRangeLabel radius={radius} color={color}>{`${label} · ${formatDefenseRange(radius)}`}</DefenseRangeLabel>
  </group>
}

function RadarLinkLine({battery,radar}:{battery:Point;radar:Point}){
  const [x,z]=battery,[radarX,radarZ]=radar
  const points=useMemo<[number,number,number][]>(()=>[[radarX,.2,radarZ],[x,.2,z]],[x,z,radarX,radarZ])
  return <Line points={points} color="#75cfff" transparent opacity={.65} dashed dashSize={.18} gapSize={.12} depthTest={false} depthWrite={false} raycast={ignoreRaycast}/>
}

function LocalWeaponRange({asset,profile,preview}:{asset:Asset;profile:EffectiveDefenseProfile;preview:boolean}){
  const color='#f1c878'
  const local=`${asset.kind.toUpperCase()} LOCAL · ${formatDefenseRange(profile.baseRange)}`
  const boost=asset.kind==='aaa'&&profile.range>profile.baseRange?` → ${formatDefenseRange(profile.range)} LINKED`:''
  return <group position={to3(asset.position,.12)} renderOrder={8}>
    <Ring radius={profile.baseRange} color={color} opacity={.8} dashSize={.12} gapSize={.1} lineWidth={1.5}/>
    <DefenseRangeLabel radius={profile.baseRange} color={color}>{`${preview?'PREVIEW · ':''}${local}${boost}`}</DefenseRangeLabel>
  </group>
}

const WeaponCoveragePerimeter=memo(function WeaponCoveragePerimeter({circles,preview}:{circles:CoverageCircle[];preview:boolean}){
  return <>
    {circleUnionPaths(circles).map((points,index)=>{
      const path=points.map(point=>to3(point,.132))
      return <group key={index} renderOrder={7}>
        <Line points={path} color="#101b16" transparent opacity={.84} lineWidth={4} dashed={preview} dashSize={.25} gapSize={.14} depthTest={false} depthWrite={false} raycast={ignoreRaycast}/>
        <Line points={path} color="#a9efae" transparent opacity={.95} lineWidth={2} dashed={preview} dashSize={.25} gapSize={.14} depthTest={false} depthWrite={false} raycast={ignoreRaycast}/>
      </group>
    })}
  </>
}, (previous,next)=>previous.preview===next.preview && previous.circles.length===next.circles.length &&
  previous.circles.every(({position,radius},index)=>{
    const other=next.circles[index]
    return radius===other.radius && position[0]===other.position[0] && position[1]===other.position[1]
  }))

function FriendlyDefenseCoverage({sites,preview,focusedId,movedId,deploying,overview}:{
  sites:Asset[];preview?:Asset;focusedId?:string;movedId?:string;deploying:boolean;overview:boolean
}){
  // A proposed radar can change the engagement areas of already built weapons.
  const layout=preview?[...sites,preview]:sites
  const radars=layout.filter(site=>site.kind==='radar'&&isOperationalSite(site))
  const batteries=layout.flatMap(asset=>{
    const profile=effectiveDefenseProfile(asset,layout)
    return profile?[{asset,profile}]:[]
  })
  const hasDetail=(id:string)=>deploying||id===focusedId||id===movedId||id===preview?.id
  const detailedBatteries=batteries.filter(({asset})=>hasDetail(asset.id))
  const links=batteries.flatMap(({asset,profile})=>profile.radarLinks
    .filter(radar=>hasDetail(asset.id)||hasDetail(radar.id))
    .map(radar=>({asset,radar})))
  const linkedRadarIds=new Set(links.map(({radar})=>radar.id))
  const perimeterBatteries=overview||preview?batteries:[]
  return <>
    <WeaponCoveragePerimeter circles={perimeterBatteries.flatMap(({profile})=>profile.coverage)} preview={Boolean(preview)}/>
    <group renderOrder={8}>
      {radars.filter(radar=>hasDetail(radar.id)||linkedRadarIds.has(radar.id)).map(radar=>
        <RadarCoverage key={radar.id} asset={radar} preview={radar.id===preview?.id}/>)}
      {detailedBatteries.map(({asset,profile})=>
        <LocalWeaponRange key={asset.id} asset={asset} profile={profile} preview={asset.id===preview?.id}/>)}
      {links.map(({asset,radar})=>
        <RadarLinkLine key={`${asset.id}:${radar.id}`} battery={asset.position} radar={radar.position}/>)}
    </group>
  </>
}

function SurveyedCoverage({asset}:{asset:Asset}){
  const survey=coverageSurveyFor(asset)
  if(!survey)return null
  const color=asset.kind==='radar'?'#f8a0a1':'#ff9b76'
  const label=asset.kind==='radar'?'RADAR SCAN':asset.kind==='sam'?'SAM LOCAL':'AAA'
  return <group position={to3(asset.position,.12)}>
    <Ring radius={survey.range} color={color} opacity={.78} dashed={asset.kind==='radar'} lineWidth={1.5}/>
    <DefenseRangeLabel radius={survey.range} color={color}>{`${label} · ${formatDefenseRange(survey.range)} · SURVEYED R${survey.round}`}</DefenseRangeLabel>
  </group>
}
function SiteSelectionRing({selected}:{selected:boolean}){
  return selected?<mesh position={[0,.01,0]} rotation={[-Math.PI/2,0,0]} raycast={ignoreRaycast}>
    <ringGeometry args={[.56,.64,32]}/><meshBasicMaterial color="#7ceaf0" depthTest={false}/>
  </mesh>:null
}

function Defense({asset,executing,enemy=true,selected=false,missiles=SAM_MISSILES_PER_ROUND,onSelect,slide=false}:{asset:Asset;executing:boolean;missiles?:number;enemy?:boolean;selected?:boolean;onSelect?:()=>void;slide?:boolean}){
  if(enemy&&asset.intel==='unknown')return null
  if(asset.kind==='radar')return <Radar asset={asset} executing={executing} enemy={enemy} selected={selected} onSelect={onSelect}/>
  const magazine=Math.max(0,Math.floor(defenseProfile(asset)?.magazine??SAM_MISSILES_PER_ROUND))
  const operational=isOperationalSite(asset)
  const model=<group position={slide?[0,.15,0]:to3(asset.position,.15)} onClick={event=>{event.stopPropagation();onSelect?.()}}>
    <SiteSelectionRing selected={selected}/>
    {asset.kind==='sam'?
      <mesh geometry={samModel(magazine,operational?missiles:0)} material={groundSiteMaterial(enemy,operational)} castShadow dispose={null}/>:
      <>
        <mesh castShadow><cylinderGeometry args={[.34,.42,.15,8]}/><meshStandardMaterial color={asset.health>0?'#7a493d':'#292522'}/></mesh>
        <mesh position={[0,.28,0]}><boxGeometry args={[.45,.28,.2]}/><meshStandardMaterial color="#4d4036"/></mesh>
      </>
    }
  </group>
  return slide?<AaaSlide position={asset.position}>{model}</AaaSlide>:model
}

function AircraftModel({role,enemy=false,reinforcement=false,openingPosition}:{role:Squadron['role'];enemy?:boolean;reinforcement?:boolean;openingPosition?:OpeningPositionCue}){
  const silhouette=useContext(AircraftSilhouette)
  const model=aircraftModel(role,enemy)
  const material=reinforcement?reinforcementSilhouetteMaterial:model.silhouetteMaterial
  if(role==='fighter'){
    return <Suspense fallback={<mesh geometry={model.silhouette} material={material} dispose={null}/>}>
      <FighterAirframe enemy={enemy} silhouette={silhouette} silhouetteMaterial={material} openingPosition={openingPosition}/>
    </Suspense>
  }
  return <mesh geometry={silhouette?model.silhouette:model.model} material={silhouette?material:model.material} dispose={null}/>
}

function SearchAreaOverlay({points,selected,tintColor}:{points:Point[];selected:boolean;tintColor?:string}){
  if(points.length<4)return null
  const minX=Math.min(...points.map(point=>point[0])),maxX=Math.max(...points.map(point=>point[0])),minZ=Math.min(...points.map(point=>point[1])),maxZ=Math.max(...points.map(point=>point[1]))
  const width=Math.max(.3,maxX-minX),height=Math.max(.3,maxZ-minZ),center:[number,number]=[(minX+maxX)/2,(minZ+maxZ)/2],color=tintColor??(selected?'#7ceaf0':'#348c93')
  const vertical=Array.from({length:6},(_,index)=>minX+width*index/5),horizontal=Array.from({length:6},(_,index)=>minZ+height*index/5)
  return <group renderOrder={2}><mesh position={to3(center,.026)} rotation={[-Math.PI/2,0,0]}><planeGeometry args={[width,height]}/><meshBasicMaterial color={color} transparent opacity={selected ? .12 : .045} depthTest={false} depthWrite={false}/></mesh><Line points={[to3([minX,minZ],.034),to3([maxX,minZ],.034),to3([maxX,maxZ],.034),to3([minX,maxZ],.034),to3([minX,minZ],.034)]} color={color} transparent opacity={selected ? .9 : .32} lineWidth={selected?1.4:.8} depthTest={false}/>{vertical.map((x,index)=><Line key={`vertical-${index}`} points={[to3([x,minZ],.032),to3([x,maxZ],.032)]} color={color} transparent opacity={selected ? .5 : .16} lineWidth={.65} depthTest={false}/>) }{horizontal.map((z,index)=><Line key={`horizontal-${index}`} points={[to3([minX,z],.033),to3([maxX,z],.033)]} color={color} transparent opacity={selected ? .5 : .16} lineWidth={.65} depthTest={false}/>)}</group>
}

function StrikeReleasePreview({center,range=6,label='MISSILE RELEASE · 6 UNITS'}:{center:Point;range?:number;label?:string}){
  const points=useMemo(()=>Array.from({length:97},(_,index)=>{const angle=index*Math.PI*2/96;return to3([center[0]+Math.cos(angle)*range,center[1]+Math.sin(angle)*range],.035)}),[center,range])
  return <group renderOrder={7}><group position={to3(center,.065)}><Ring radius={.75} color="#f1c65b" opacity={.95} dashed={false} lineWidth={2}/></group><mesh position={to3(center,.026)} rotation={[-Math.PI/2,0,0]}><circleGeometry args={[range,64]}/><meshBasicMaterial color="#d99a25" transparent opacity={.055} depthWrite={false}/></mesh><Line points={points} color="#f1c65b" transparent opacity={.78} dashed dashSize={.28} gapSize={.18} lineWidth={1.2} depthTest={false}/><Billboard position={to3([center[0],center[1]-range-.32],.09)} follow lockZ={false}><Text fontSize={.17} color="#f4d074" anchorX="center" outlineWidth={.012} outlineColor="#201708">{label}</Text></Billboard></group>
}

function Route({squadron,selected,packageReview=false,recoveryLabel,escortRoute=false,showPattern=true,returnRoute}:{squadron:Squadron,selected:boolean,packageReview?:boolean;recoveryLabel?:string;escortRoute?:boolean;showPattern?:boolean;returnRoute?:Point[]}){
  if(squadron.route.length<2)return null
  const ingressLength=Math.min(squadron.routeIngress.length,squadron.route.length),ingress=escortRoute?squadron.route:squadron.route.slice(0,ingressLength),station=squadron.route.slice(Math.max(0,ingressLength-1)),hasStation=station.length>1
  const ghostOpacity=packageReview?.62:.18
  const hasReturn=Boolean(returnRoute&&returnRoute.length>1)
  const recovery=!hasReturn&&Boolean(squadron.plannedRecoveryFieldId||recoveryLabel),routeColor=escortRoute?'#9ee6a8':recovery?'#9ee6a8':selected?squadron.mission==='forward-patrol'?PATROL_ROUTE_COLOR:'#7ceaf0':'#348c93'
  const annotationPoint=station[Math.floor(station.length/2)]??squadron.route.at(-1)??[0,0]
  return <group>{ingress.length>1?<Line points={ingress.map(p=>to3(p,.065))} color={routeColor} opacity={selected||recovery||escortRoute?1:ghostOpacity} transparent lineWidth={selected||recovery||escortRoute?2.2:1} {...flightLineLayer}/>:null}{(showPattern||hasReturn)&&hasStation&&!recovery?<Line points={station.map(p=>to3(p,.07))} color={escortRoute?routeColor:selected?'#f1c65b':'#7a7250'} opacity={escortRoute?1:selected?.9:ghostOpacity} transparent lineWidth={selected||escortRoute?1.7:1} {...flightLineLayer}/>:null}{showPattern&&squadron.mission==='search-area'&&!recovery?<SearchAreaOverlay points={station.slice(1)} selected={selected||escortRoute} tintColor={escortRoute?routeColor:undefined}/>:null}{returnRoute&&hasReturn?<Line points={returnRoute.map(p=>to3(p,.075))} color="#d4b4ff" transparent opacity={.93} dashed dashSize={.26} gapSize={.16} lineWidth={2} {...flightLineLayer}/>:null}{escortRoute?<Billboard position={to3(annotationPoint,.88)} follow lockZ={false}><Text fontSize={.19} color={routeColor} anchorX="center" outlineWidth={.015} outlineColor="#10150f">MAX ESCORT ROUTE</Text></Billboard>:null}{selected&&!escortRoute?ingress.map((p,i)=><group key={i} position={to3(p,.08)}><mesh position={[0,.1,0]}><sphereGeometry args={[i===ingress.length-1?.15:.1,12,8]}/><meshBasicMaterial color={recovery?'#9ee6a8':friendly}/></mesh></group>):null}{recoveryLabel?<Billboard position={to3(returnRoute?.at(-1)??squadron.route.at(-1)??[0,0],.82)} follow lockZ={false}><Text fontSize={.18} color="#9ee6a8" anchorX="center" outlineWidth={.012} outlineColor="#102015">RTB · {recoveryLabel}</Text></Billboard>:null}</group>
}

type FlightStatus={aircraft:number;damaged:number;fraction:number;hasDamage:boolean;strength:number;morale:number;action:string;landed:boolean}
const strengthToAircraft=(strength:number,maxAircraft:number)=>strength<=0?0:Math.max(1,Math.min(maxAircraft,Math.ceil(strength/25)))
const actionLabel=flightActivityLabel
function AircraftSmoke(){
  const ref=useRef<THREE.Group>(null)
  const age=useRef(0)
  useFrame((_,delta)=>{age.current+=delta;if(!ref.current)return;ref.current.children.forEach((child,index)=>{const cycle=(age.current*.5+index*.34)%1;child.position.z=-.36-cycle*.8;child.position.y=.02+Math.sin(age.current*2+index)*.035;const scale=.12+cycle*.24;child.scale.setScalar(scale);((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity=(1-cycle)*.46})})
  return <group ref={ref}>{[0,1,2].map(i=><mesh key={i}><sphereGeometry args={[.18,6,4]}/><meshBasicMaterial color="#34342f" transparent opacity={.38} depthWrite={false}/></mesh>)}</group>
}

function ActivityGlyph3D({action}:{action:string}){
  const glyph=deriveFlightGlyph(action,false)
  if(glyph.kind==='none')return null
  const plateColor=glyph.kind==='pursuit'?'#604010':glyph.kind==='returning'?'#25492e':'#124d54'
  const foreground='#fffdf0'
  const lineProps={color:foreground,transparent:true,opacity:1,lineWidth:3,depthTest:false} as const
  return <Billboard position={[0,.82,0]} follow lockZ={false}><group>
    <mesh renderOrder={34}><circleGeometry args={[.22,24]}/><meshBasicMaterial color={plateColor} transparent opacity={.96} depthTest={false} depthWrite={false}/></mesh>
    {glyph.kind==='intercept'?<Line points={[[ -.09,.12,.006],[.105,0,.006],[-.09,-.12,.006]]} {...lineProps}/>:null}
    {glyph.kind==='pursuit'?<Line points={[[ -.105,.13,.006],[.125,0,.006],[-.105,-.13,.006],[-.105,.13,.006]]} {...lineProps}/>:null}
    {glyph.kind==='returning'?<Line points={[[0,.14,.006],[.14,0,.006],[0,-.14,.006],[-.14,0,.006],[0,.14,.006]]} {...lineProps}/>:null}
  </group></Billboard>
}

const compactDogfight = { cardX: .82, cardStep: .4, cardScale: 1.19, banner: 4.94, bannerStep: .51, bannerWidth: .72 }
const desktopDogfight = { cardX: 1.06, cardStep: .73, cardScale: 1, banner: 5.33, bannerStep: .92, bannerWidth: 1 }

function useDogfightLayout() {
  return useThree(({ size }) => usesCompactUnitCards(size.width, size.height) ? compactDogfight : desktopDogfight)
}

function bannerHeight(layout: typeof desktopDogfight, friendlyCount: number, hostileCount: number) {
  return layout.banner + layout.bannerStep * Math.max(0, friendlyCount - 1, hostileCount - 1)
}

interface FlightProps {
  flight: Squadron | EnemyFlight
  frame: UnitFrame
  track?: UnitTrack
  contact?: HostileUnitProjection
  sceneClock: FrameClock
  authoritativeSeconds: number
  status: FlightStatus
  activeEvent?: CombatEvent
  recoveryLabel?: string
  openingPosition?: OpeningPositionCue
  onInspect?: () => void
  selected?: boolean
  dogfight?: DogfightFlight
  cardRow: number
  friendlyTeamColor: string
  hostileTeamColor: string
}

function Flight({ flight, frame, track, contact, sceneClock, authoritativeSeconds, status, activeEvent, recoveryLabel,
  openingPosition, onInspect, selected, dogfight, cardRow, friendlyTeamColor, hostileTeamColor }: FlightProps) {
  const anchor = useRef<THREE.Group>(null)
  const formation = useRef<THREE.Group>(null)
  const aircraft = useRef<(THREE.Group | null)[]>([])
  const layout = useDogfightLayout()
  const enemy = !!contact
  const radar = contact?.visibility === 'radar'
  const count = Math.min(formationSlots.length, status.aircraft)
  const reaction = useRef({ age: 2, strike: false })
  const reactionEvent = activeEvent?.detail.includes(flight.callsign) && (airLossTitles.has(activeEvent.title)
    || !enemy && (airDamageTitles.has(activeEvent.title) || activeEvent.title === 'WEAPONS IMPACT')) ? activeEvent : undefined
  useEffect(() => {
    if (reactionEvent) reaction.current = { age: 0, strike: reactionEvent.title === 'WEAPONS IMPACT' }
  }, [reactionEvent])
  useFrame((_, delta) => {
    const time = sceneClock.time
    const render = sampleUnitTrackForRender(track, time, authoritativeSeconds, contact ? { contactStart: contact.visibleSince } : undefined) ?? frame
    anchor.current?.position.set(render.position[0], flightHeight, render.position[1])
    const group = formation.current
    if (!group) return
    reaction.current.age += delta
    if (dogfight && time >= dogfight.entry.time) {
      group.position.set(0, 0, 0)
      group.rotation.set(0, 0, 0)
      for (let index = 0; index < count; index++) {
        const jet = aircraft.current[index]
        if (!jet) continue
        const pose = dogfightPose(dogfight, index, time, render)
        jet.position.set(pose.x, pose.y, pose.z)
        jet.rotation.set(pose.pitch, pose.yaw, pose.bank, 'YXZ')
      }
      return
    }
    const { age, strike } = reaction.current
    const fade = Math.max(0, 1 - age / 1.35)
    const lift = strike ? -Math.sin(Math.min(1, age * 2.5) * Math.PI) * .13 : Math.sin(age * 18) * .055
    const bank = sampledBank(track?.frames ?? [], time, .24) + Math.sin(age * (strike ? 8 : 23)) * (strike ? .12 : .18) * fade
    group.position.set(render.position[0], flightHeight + lift * fade, render.position[1])
    group.rotation.set(strike ? 0 : -Math.sin(age * 9) * .08 * fade, headingAngle(render.position, render.facing, group.rotation.y), bank, 'YXZ')
    for (let index = 0; index < count; index++) {
      const jet = aircraft.current[index]
      if (!jet) continue
      if (count === 1) jet.position.set(0, 0, 0)
      else jet.position.set(...formationSlots[index])
      jet.rotation.set(0, 0, 0)
    }
  })

  if (status.landed || count <= 0) return null
  if (radar) return <group ref={anchor} position={to3(frame.position, flightHeight)}>
    <mesh rotation={[-Math.PI / 2, 0, Math.PI / 4]}><planeGeometry args={[.72,.72]}/><meshBasicMaterial color={amber} transparent opacity={.58} depthWrite={false}/></mesh>
    <Billboard position={[0,.56,0]}><Text fontSize={.18} color={amber} anchorX="center" outlineWidth={.012} outlineColor="#100a03">{contact.trackId} · {contact.identityKnown ? identifiedAircraftType(flight) : 'UNKNOWN AIRCRAFT'}</Text></Billboard>
    <group position={[0,-.6,0]}><Ring radius={1.1} color={amber} opacity={.18}/></group>
  </group>
  const card = <UnitCard3D data={aircraftCardData(flight, frame, enemy ? 'visual' : 'friendly', contact?.trackId)!}
    selected={selected} color={enemy ? hostileTeamColor : friendlyTeamColor} position={dogfight ? [0,0,0] : [0, enemy ? 1.36 : 1.25, 0]} onSelect={onInspect}/>
  return <>
    <group ref={formation}>
      {formationSlots.slice(0, count).map((_, index) => <group key={index} ref={node => { aircraft.current[index] = node }}>
        <AircraftModel role={flight.role} enemy={enemy} openingPosition={frame.mode === 'dogfighting' ? openingPosition : undefined}/>
        {status.hasDamage && index === 0 ? <AircraftSmoke/> : null}
      </group>)}
    </group>
    {dogfight ? <DogfightWake count={count} clock={sceneClock} flight={dogfight}/> : null}
    <group ref={anchor} position={to3(frame.position, flightHeight)}>
      {!enemy && !dogfight ? <ActivityGlyph3D action={status.action}/> : null}
      {!dogfight && recoveryLabel ? <Billboard position={[0,.64,0]}><Text fontSize={.16} color="#9ee6a8" anchorX="center" outlineWidth={.01} outlineColor="#102015">LANDING AT {recoveryLabel}</Text></Billboard> : null}
      {!dogfight ? card : null}
      {!dogfight && enemy ? <group position={[0,-.6,0]}><Ring radius={1.1} color={hostileTeamColor} opacity={.3}/></group> : null}
    </group>
    {dogfight ? <Billboard position={to3(dogfight.center, 4.05)}>
      <group scale={layout.cardScale} position={[enemy ? layout.cardX : -layout.cardX, cardRow * layout.cardStep, 0]}>{card}</group>
    </Billboard> : null}
  </>
}

function ReinforcementFlight({call,progress}:{call:ReinforcementCall;progress:number}){
  const ref=useRef<THREE.Group>(null);const start=call.time/EXECUTION_SECONDS
  const curve=useMemo(()=>flightCurve(call.route,.74),[call.route])
  const local=clamp01((progress-start)/Math.max(.01,1-start))
  useFrame(()=>{if(!ref.current)return;const p=flightPoint(curve,local);const q=flightPoint(curve,Math.min(.999,local+.012));ref.current.position.copy(p);ref.current.lookAt(q)})
  if(progress<start)return null
  return <group><Line points={call.route.map(p=>to3(p,.3))} color="#f1c65b" transparent opacity={.5} dashed dashSize={.18} gapSize={.12} lineWidth={1.2} {...flightLineLayer}/><group ref={ref} position={flightPoint(curve,local)}><group scale={2.38}><AircraftModel role="fighter" reinforcement/></group><Text position={[0,.5,0]} fontSize={.23} color="#f1c65b" anchorX="center">{call.type==='alert-cap'?'ALERT PAIR':'REPLACEMENT'}</Text></group></group>
}

function useWideZoomSilhouettes(executing:boolean){
  const [silhouette,setSilhouette]=useState(true)
  useFrame(({camera,size})=>{
    if(!executing||!(camera instanceof THREE.OrthographicCamera))return
    const pixelsPerUnit=size.height*camera.zoom/(camera.top-camera.bottom)
    const next=aircraftSilhouetteAtScale(pixelsPerUnit,silhouette)
    if(next!==silhouette)setSilhouette(next)
  })
  return silhouette
}

function useSceneVisualClock(seconds:number,clockKey:string){
  const state=useRef({key:clockKey,clock:createFrameClock(seconds)})
  if(state.current.key!==clockKey)state.current={key:clockKey,clock:createFrameClock(seconds)}
  useFrame(({clock},delta)=>{advanceFrameClock(state.current.clock,seconds,clock.elapsedTime,delta)})
  return state.current.clock
}

// A tiny immutable texture keeps the bevel and side accents in the same draw
// as the backdrop, so the cue can fade as a unit.
const engagementPlate = (() => {
  const width = 256, height = 64
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const end = Math.min(x, width - 1 - x)
    const edge = Math.min(y, height - 1 - y)
    if (end + edge < 9) continue
    const accent = x < 4 ? [119, 225, 226] : x > width - 5 ? [247, 148, 106] : undefined
    const color = accent ?? (edge === 0 || end + edge === 9 ? [112, 151, 151] : [24, 41, 45])
    pixels.set([...color, 255], (y * width + x) * 4)
  }
  const texture = new THREE.DataTexture(pixels, width, height)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
})()

function EngagementCueBackdrop({meshRef}:{meshRef:{current:THREE.Mesh|null}}){
  return <mesh ref={meshRef} position={[0,-.065,-.04]} renderOrder={45} raycast={ignoreRaycast}>
    <planeGeometry args={[4.08,.96]}/>
    <meshBasicMaterial map={engagementPlate} transparent opacity={.94} depthTest={false} depthWrite={false} toneMapped={false}/>
  </mesh>
}

function ActiveSequenceVisual({sequence,seconds,sceneClock}:{sequence:CombatSequence;seconds:number;sceneClock:FrameClock}){
  const layout = useDogfightLayout()
  const eventText=useRef<THREE.Mesh>(null),labelText=useRef<THREE.Mesh>(null),contextText=useRef<THREE.Mesh>(null),shotText=useRef<THREE.Mesh>(null),backdrop=useRef<THREE.Mesh>(null)
  const presentation=sequence.kind==='dogfight'?fighterEngagementPresentationAt(sequence,seconds):undefined
  useFrame(()=>{
    if(sequence.kind!=='dogfight')return
    const current=fighterEngagementPresentationAt(sequence,sceneClock.time)
    for(const [mesh,opacity] of [[eventText.current,current.eventCueOpacity],[labelText.current,current.presentationOpacity],[contextText.current,current.presentationOpacity],[shotText.current,current.presentationOpacity]] as const){
      if(!mesh)continue
      mesh.renderOrder=55
      const material=mesh.material as (THREE.Material&{fillOpacity?:number})|undefined
      if(material){material.depthTest=false;material.depthWrite=false;material.opacity=opacity;if(material.fillOpacity!==undefined)material.fillOpacity=opacity}
    }
    const material=backdrop.current?.material as THREE.MeshBasicMaterial|undefined
    if(material)material.opacity=.94*current.presentationOpacity
  })
  if(sequence.kind==='flyby'){const exchange=sequence.exchanges[0];return <Billboard position={[sequence.location[0],1.25,sequence.location[1]]} follow lockZ={false}><Text fontSize={.16} color={exchange?.hit?'#ffcf62':'#d4d2c6'} anchorX="center" outlineWidth={.012} outlineColor="#080806">RETURN FIRE · {exchange?.hit?'HIT':'MISS'}</Text></Billboard>}
  if(sequence.kind==='pursuit')return <Billboard position={[sequence.location[0],1.35,sequence.location[1]]} follow lockZ={false}><Text fontSize={.22} color="#f4e7b1" anchorX="center" outlineWidth={.015} outlineColor="#080806">RECON UNDER PURSUIT</Text></Billboard>
  if(sequence.kind==='dogfight'&&presentation){
    const eventColor=presentation.eventCueTone==='neutral'?'#d4d2c6':'#f1c65b'
    const recentExchange=[...sequence.exchanges].reverse().find(exchange=>seconds>=exchange.time&&seconds<exchange.time+.7)
    const shotLabel=recentExchange?.probability?`${sequence.engagement.sides.friendly.includes(recentExchange.attackerId)?'FRIENDLY':'HOSTILE'} ${recentExchange.hit?'HIT':'MISS'} · ${recentExchange.hit?`${recentExchange.damage} DAMAGE · `:''}${Math.round(recentExchange.probability.finalHitProbability*100)}% SHOT`:undefined
    return <group>
      <Billboard position={to3(sequence.location, bannerHeight(layout, presentation.friendlyCount, presentation.hostileCount))} follow lockZ={false}>
        <EngagementCueBackdrop meshRef={backdrop}/>
        {presentation.eventCue&&presentation.eventCueOpacity>.05?<Text ref={eventText} position={[0,.21,0]} fontSize={.24} color={eventColor} fillOpacity={presentation.eventCueOpacity} anchorX="center" outlineWidth={.016} outlineColor="#080806" renderOrder={55}>{presentation.eventCue}</Text>:null}
        <Text ref={labelText} position={[0,-.055,0]} fontSize={.20} color="#f4e7b1" fillOpacity={presentation.presentationOpacity} anchorX="center" outlineWidth={.012} outlineColor="#080806" renderOrder={55}>{presentation.label}</Text>
        {shotLabel?<Text ref={shotText} position={[0,-.30,0]} fontSize={.16} color={recentExchange?.hit?'#ffcf62':'#d4d2c6'} anchorX="center" outlineWidth={.01} outlineColor="#080806" renderOrder={55}>{shotLabel}</Text>:presentation.contextCue?<Text ref={contextText} position={[0,-.30,0]} fontSize={.16} color="#f1c65b" anchorX="center" outlineWidth={.01} outlineColor="#080806" renderOrder={55}>{presentation.contextCue}</Text>:null}
      </Billboard>
    </group>
  }
  const visualStart=sequence.start
  const local=clamp01((seconds-visualStart)/Math.max(.01,sequence.end-visualStart))
  const radius=sequence.kind==='dogfight'?1.05:.5
  const loops=Array.from({length:32},(_,i)=>{const t=i/31*Math.PI*2+local*Math.PI*2;return [sequence.location[0]+Math.cos(t)*radius,.64+Math.sin(i*.7)*.05,sequence.location[1]+Math.sin(t)*radius*.62] as [number,number,number]})
  const label=presentation?.label??(sequence.kind==='defense'?'GROUND FIRE':'ATTACK RUN')
  const presentationOpacity=presentation?.presentationOpacity??1
  const eventColor=presentation?.eventCueTone==='friendly'?friendly:presentation?.eventCueTone==='hostile'?hostile:presentation?.eventCueTone==='warning'?'#f1c65b':'#d4d2c6'
  const contextColor=presentation?.numericalCue==='FRIENDLY ADVANTAGE'?friendly:presentation?.numericalCue==='HOSTILE ADVANTAGE'?hostile:'#d4d2c6'
  return <group>
    {presentation?.stage!=='resolved'?<><Line points={loops} color={sequence.kind==='dogfight'?hostile:amber} transparent opacity={.72*presentationOpacity} lineWidth={2}/><Line points={loops.map((p,i)=>[p[0]*.985+sequence.location[0]*.015,p[1]+.05,p[2]*.985+sequence.location[1]*.015] as [number,number,number])} color={friendly} transparent opacity={.58*presentationOpacity} lineWidth={1.4}/></>:null}
    <Billboard position={[sequence.location[0],1.48,sequence.location[1]]} follow lockZ={false}>
      {presentation?.eventCue?<Text position={[0,.12,0]} fontSize={.25} color={eventColor} fillOpacity={presentation.eventCueOpacity} anchorX="center" outlineWidth={.017} outlineColor="#080806">{presentation.eventCue}</Text>:null}
      <Text position={[0,-.13,0]} fontSize={.18} color="#f4e7b1" fillOpacity={presentationOpacity} anchorX="center" outlineWidth={.013} outlineColor="#080806">{label}</Text>
      {presentation?.contextCue?<Text position={[0,-.34,0]} fontSize={.14} color={contextColor} fillOpacity={presentationOpacity} anchorX="center" outlineWidth={.01} outlineColor="#080806">{presentation.contextCue}</Text>:null}
    </Billboard>
  </group>
}

function ActiveDogfightVisual({engagement}:{engagement:ActiveDogfightPresentation}){
  const labelText=useRef<THREE.Mesh>(null),contextText=useRef<THREE.Mesh>(null),backdrop=useRef<THREE.Mesh>(null)
  useFrame(()=>{
    for(const mesh of [labelText.current,contextText.current])if(mesh){mesh.renderOrder=55;const material=mesh.material as THREE.Material;material.depthTest=false;material.depthWrite=false}
    const material=backdrop.current?.material as THREE.Material|undefined
    if(material){material.depthTest=false;material.depthWrite=false}
  })
  const layout = useDogfightLayout()
  const { friendly, hostile } = engagement.sides
  const label = `${friendly.length}V${hostile.length} DOGFIGHT`
  const context = engagement.mergedAt === undefined ? 'OPENING FIRE' : 'MERGED · ACTIVE'
  return <Billboard position={to3(engagement.location, bannerHeight(layout, friendly.length, hostile.length))}>
    <group scale={[layout.bannerWidth, .82, 1]}><EngagementCueBackdrop meshRef={backdrop}/></group>
    <Text ref={labelText} position={[0,.08,0]} fontSize={.225} color="#f4e7b1" anchorX="center" outlineWidth={.014} outlineColor="#080806" renderOrder={55}>{label}</Text>
    <Text ref={contextText} position={[0,-.2,0]} fontSize={.15} color="#f1c65b" anchorX="center" outlineWidth={.01} outlineColor="#080806" renderOrder={55}>{context}</Text>
  </Billboard>
}

function friendlyStatusAt(squadron:Squadron,frame:UnitFrame|undefined,initialStrength?:number):FlightStatus{
  const strength=frame?.strength??squadron.strength??Math.max(0,(squadron.aircraft/Math.max(1,squadron.maxAircraft))*100)
  const morale=frame?.morale??squadron.morale??70
  const aircraft=frame?.aircraft??strengthToAircraft(strength,squadron.maxAircraft)
  const damaged=Math.max(0,Math.round((100-strength)/25)-(squadron.maxAircraft-aircraft))
  return {aircraft,damaged,fraction:clamp01(strength/100),strength,morale,action:actionLabel(frame?.mode??squadron.status),hasDamage:strength<(initialStrength??squadron.strength??100),landed:frame?.mode==='recovered'||frame?.mode==='grounded'}
}

function enemyStatusAt(flight:EnemyFlight,frame:UnitFrame,initialStrength?:number):FlightStatus{
  const strength=frame.strength
  return {aircraft:frame.aircraft,damaged:0,fraction:clamp01(strength/100),strength,morale:frame.morale,action:actionLabel(frame.mode),hasDamage:strength<(initialStrength??100),landed:frame.mode==='recovered'||frame.mode==='grounded'}
}


export interface BattlefieldProps {online?:boolean;projection?:React.RefObject<MapAnchor|null>;rosterId?:string;phoneRoster?:PhoneRoster;searchZone?:{position:Point;radius:number;label?:string};cameraMemory?:{current:CameraPoseSnapshot|undefined};squadrons:Squadron[]; assets:Asset[]; playerAssets:Asset[]; mappedAreas:Point[]; terrain?:TerrainMap; discoveredBoundaries?:BoundarySegment[]; presentationBounds?:WorldBounds; planningBounds?:WorldBounds; friendlyTerritory?:FriendlyTerritory; selectedId:string; followId?:string; focusPoint?:Point; focusRequestKey?:number; focusZoom?:number; focusedDebriefEvent?:string; onDebriefFocus?:DebriefFocus; placementId:string; aaaPlacement?:{isValid:(point:Point)=>boolean;onStage:(point:Point)=>void}; aaaOrigin?:Point; aaaMovedId?:string; positionedPlacementIds?:string[]; showDefenseCoverage?:boolean; showTerritoryBorders?:boolean; groundAssetsProjected?:boolean; onPlacementSelect?:(id:string)=>void; planningBaseId?:string; executionBaseId?:string; planningRecoveryFieldId?:string; plannedFormationIds?:string[]; routeOrigin?:Point; editingReturn?:boolean; recoveryRoute?:Point[]; onReturnWaypoints?:(waypoints:Point[])=>boolean|void; routePlanningEnabled?:boolean; lockedPlan?:boolean; showMissionPreview?:boolean;  selectingGroundTarget?:boolean; onGroundTargetSelect?:(id:string)=>void; selectedAssetId?:string; inspectedFlightId?:string; onAssetInspect?:(id:string)=>void; onFlightInspect?:(id:string)=>void; escortPreview?:{targetId:string}; phase:Phase; progress:number; activeEvent?:CombatEvent; executionResult?:RoundResult; packageReview?:boolean; economySelectionId?:string; showResupplyAircraft?:boolean; resupplyRepairIds?:ReadonlySet<string>; onPlanningBaseSelect?:(id:string)=>void; onPlanningFormationSelect?:(id:string)=>void; protectRadii?:readonly number[]; onPlanningProtectRing?:(point:Point,radius:number)=>boolean; onPlanningRecoverySelect?:(id:string)=>void; onExecutionBaseSelect?:(id:string)=>void; onEconomySelect?:(id:string)=>void; onEconomyFormationSelect?:(id:string)=>void; construction?:{kind:ConstructibleAssetKind;placement?:Point;isValid:(point:Point)=>boolean;onStage:(point:Point)=>void}; isPlacementValid?:(point:Point)=>boolean; onRoute:(route:Point[])=>boolean|void; onPlace:(id:string,position:Point)=>void}
type BattlefieldSceneProps=BattlefieldProps&{poseMemory:{current:CameraPoseSnapshot|undefined}}
function BattlefieldScene({online,rosterId,phoneRoster,searchZone,squadrons,assets,playerAssets,mappedAreas,terrain,presentationBounds,planningBounds,friendlyTerritory,selectedId,followId,focusPoint,focusRequestKey,focusZoom,focusedDebriefEvent,onDebriefFocus,placementId,aaaPlacement,aaaOrigin,aaaMovedId,positionedPlacementIds,showDefenseCoverage=true,showTerritoryBorders=true,groundAssetsProjected=false,onPlacementSelect,planningBaseId,executionBaseId,planningRecoveryFieldId,plannedFormationIds=[],routeOrigin,editingReturn=false,recoveryRoute,onReturnWaypoints,routePlanningEnabled=false,lockedPlan=false,showMissionPreview=false,selectingGroundTarget=false,onGroundTargetSelect,selectedAssetId,inspectedFlightId,onAssetInspect,onFlightInspect,escortPreview,phase,progress,activeEvent,executionResult,packageReview,economySelectionId,showResupplyAircraft=false,resupplyRepairIds,onPlanningBaseSelect,onPlanningFormationSelect,protectRadii,onPlanningProtectRing,onPlanningRecoverySelect,onExecutionBaseSelect,onEconomySelect,onEconomyFormationSelect,construction,isPlacementValid,onRoute,onPlace,poseMemory}:BattlefieldSceneProps){
  const friendlyTeamColor=online?'#4ba8ff':friendly
  const hostileTeamColor=online?'#ef625d':hostile
  const selected=squadrons.find(s=>s.id===selectedId)!
  const playerBase=playerAssets.find(a=>a.kind==='base')?.position??[-7.8,11.2]
  const resolvedTerritory=useMemo<FriendlyTerritory>(()=>friendlyTerritory??{center:playerBase,radius:4.5},[friendlyTerritory,playerBase[0],playerBase[1]])
  const knownBounds=useMemo(()=>{const bounds=territoryBounds(resolvedTerritory);for(const point of mappedAreas){bounds.minX=Math.min(bounds.minX,point[0]-MAPPED_RADIUS);bounds.maxX=Math.max(bounds.maxX,point[0]+MAPPED_RADIUS);bounds.minZ=Math.min(bounds.minZ,point[1]-MAPPED_RADIUS);bounds.maxZ=Math.max(bounds.maxZ,point[1]+MAPPED_RADIUS)}return bounds},[mappedAreas,resolvedTerritory])
  const debriefSites=useMemo(()=>phase==='debrief'&&executionResult?debriefMapSites(executionResult):[],[phase,executionResult])
  const resolvedPlanningBounds=useMemo(()=>{
    const bounds={...(planningBounds??expandBounds(knownBounds,4))}
    for(const site of debriefSites){bounds.minX=Math.min(bounds.minX,site.position[0]-6);bounds.maxX=Math.max(bounds.maxX,site.position[0]+6);bounds.minZ=Math.min(bounds.minZ,site.position[1]-6);bounds.maxZ=Math.max(bounds.maxZ,site.position[1]+6)}
    return bounds
  },[knownBounds,planningBounds,debriefSites])
  const resolvedPresentationBounds=useMemo(()=>debriefSites.length?expandBounds(resolvedPlanningBounds,6):presentationBounds??expandBounds(resolvedPlanningBounds,6),[presentationBounds,resolvedPlanningBounds,debriefSites])
  const presentationCenter=boundsCenter(resolvedPresentationBounds)
  const reliefGeometry=useTerrainRelief(resolvedPresentationBounds,terrain)
  const placementValidator=phase==='deploy'?isPlacementValid:phase==='adapt'?construction?.isValid:aaaPlacement?.isValid
  const placement=playerAssets.find(a=>a.id===placementId)
  const [constructionHover,setConstructionHover]=useState<Point>()
  const [activeWaypoint,setActiveWaypoint]=useState<number>()
  useEffect(()=>{if(!construction)setConstructionHover(undefined)},[construction])
  const draft=useRef<Point[]>([])
  const transitField=playerAssets.find(asset=>asset.id===selected.plannedRecoveryFieldId)
  const fixedTransitEnd=!!transitField&&transitDestination(selected,selected.routeIngress,transitField)
  const fixedProtectEnd=Boolean(selected.protectedPoint)
  const roleEditsWaypoints=true
  const editPath=editingReturn?recoveryRoute:selected.protectedTargetId?undefined:selected.routeIngress
  const protectIndex=protectRadii?selected.routeIngress.length-1:undefined
  const protectPoint=protectIndex===undefined?undefined:selected.routeIngress[protectIndex]
  const armedProtectPoint=activeWaypoint===protectIndex?protectPoint:undefined
  const {preview:protectPreview,usingTouch}=useProtectGesture(protectPoint,Boolean(armedProtectPoint),protectRadii,onPlanningProtectRing,
    ()=>{if(protectIndex!==undefined)selectWaypoint(protectIndex)},()=>setActiveWaypoint(undefined))
  const protectHintPoint=protectPreview?.atLimit?protectPreview.center
    :protectRadii?.length===0?protectPoint:armedProtectPoint
  const protectHint=protectPreview?.atLimit?`MAX RADIUS · ${protectPreview.radius.toFixed(2)}`
    :protectRadii?.length===0?'NO ROOM FOR PROTECT RING':usingTouch?'DRAG TO SIZE RING':'CLICK TO SET EDGE'
  useEffect(()=>{draft.current=[];setActiveWaypoint(undefined)},[selectedId,routePlanningEnabled,editingReturn,phase,selected.mission,selected.protectedTargetId])
  useEffect(()=>{
    if(!draft.current.length)return
    const next=editPath??[]
    if(draft.current.length!==next.length)setActiveWaypoint(undefined)
    draft.current=next.map(point=>[...point] as Point)
  },[editPath])
  const seconds=progress*(executionResult?.duration??EXECUTION_SECONDS)
  const executing=phase==='execute'
  const silhouette=useWideZoomSilhouettes(executing)
  const sceneClock=useSceneVisualClock(seconds,`${phase}:${executionResult?.round??'none'}`)
  const friendlyProjections=useMemo(()=>new globalThis.Map(phase==='execute'?squadrons.flatMap(squadron=>{const projection=projectFriendlyUnitAt(executionResult,squadron.id,seconds);return projection?[[squadron.id,projection] as const]:[]}):[]),[executionResult,phase,seconds,squadrons])
  const hostileProjections=useMemo(()=>new globalThis.Map(phase==='execute'?(executionResult?.enemyFlights??[]).flatMap(flight=>{const projection=projectHostileUnitAt(executionResult,flight.id,seconds);return projection?[[flight.id,projection] as const]:[]}):[]),[executionResult,phase,seconds])
  const dogfights = new Map<string, DogfightFlight>()
  const cardCounts = new Map<string, number>()
  const visibleFlights = executing && executionResult ? [...squadrons, ...executionResult.enemyFlights].flatMap(flight => {
    const contact = hostileProjections.get(flight.id)
    const frame = contact?.frame ?? friendlyProjections.get(flight.id)?.frame
    if (!frame) return []
    const track = unitTrackFor(executionResult, flight.id)
    const motion = track && contact?.visibility !== 'radar'
      ? dogfightFlightAt(executionResult, track, seconds, !!contact, flight.role === 'bomber', contact?.visibleSince)
      : undefined
    let cardRow = 0
    if (motion) {
      // A final burst can still need the position of a just-destroyed jet.
      dogfights.set(flight.id, motion)
      const column = `${motion.engagementId}:${motion.enemy}`
      cardRow = cardCounts.get(column) ?? 0
      if (frame.aircraft > 0) cardCounts.set(column, cardRow + 1)
    }
    return [{ flight, frame, contact, track, motion, cardRow }]
  }) : []
  const openingPositions=executing?openingPositionCuesAt(executionResult,seconds,(id,time)=>{
    if(friendlyProjections.has(id))return true
    if(time===seconds)return hostileProjections.get(id)?.visibility==='visual'
    return contactProjectionAt(executionResult,id,time)?.level==='visual'
  }):undefined
  const selectedFrame=friendlyProjections.get(selected.id)?.frame
  const followSquadron=followId?squadrons.find(s=>s.id===followId):undefined
  const friendlyFollowFrame=followId?friendlyProjections.get(followId)?.frame:undefined
  const friendlyFollowTrack=friendlyFollowFrame&&followId?unitTrackFor(executionResult,followId):undefined
  const openingStrength=friendlyFollowTrack?.frames[0]?.strength
  // Online replay squadrons already include the settled round's damage.
  const trackedSensorRange=followSquadron?effectiveSensorRange({
    ...followSquadron, strength:openingStrength??followSquadron.strength,
  }):undefined
  const followFrame=friendlyFollowFrame??(followId?hostileProjections.get(followId)?.frame:undefined)
  const trackedAirborne = friendlyFollowFrame && friendlyFollowFrame.aircraft > 0
    && !['grounded', 'trapped', 'recovered', 'destroyed'].includes(friendlyFollowFrame.mode)
  const followingDogfight = followId && dogfights.has(followId)
  const cameraFocus=focusPoint??(followId?(followFrame?.position??(phase==='execute'?undefined:followSquadron?.route[0])):undefined)
  const detectedEnemyIds=new Set(hostileProjections.keys())
  const knownEnemyAssetIds=new Set(assets.filter(asset=>!asset.hidden&&asset.intel==='confirmed').map(asset=>asset.id))
  const strikeTarget=assets.find(asset=>asset.id===selected.strikeTargetId&&asset.intel==='confirmed'&&!asset.hidden&&asset.health>0)
  const assignedStrike=phase==='plan'&&showMissionPreview&&selected.mission==='base-strike'&&strikeTarget?enemyAssetAtReport(strikeTarget):undefined
  const assignedBombingTargets=phase==='plan'&&showMissionPreview&&selected.mission==='bomb'?(selected.bombingTargets??[]).flatMap((assignment,index)=>{const asset=assets.find(item=>item.id===assignment.targetId&&item.intel==='confirmed'&&!item.hidden&&item.health>0);return asset?[{assignment,index,asset:enemyAssetAtReport(asset)}]:[]}):[]
  const enemyVisibleFor=(ids:string[])=>ids.filter(id=>id.startsWith('red-')).every(id=>detectedEnemyIds.has(id))
  const hostileFlightIds=new Set(executionResult?.enemyFlights.map(flight=>flight.id))
  const visibleWeaponEndpoint=(id:string)=>!hostileFlightIds.has(id)||detectedEnemyIds.has(id)||knownEnemyAssetIds.has(id)
  const replayWeaponEffects=executionResult?.weaponEffects??[]
  const eventEnemyIds=(executionResult?.enemyFlights??[]).filter(flight=>activeEvent?.detail.includes(flight.callsign)).map(flight=>flight.id)
  const visibleActiveEvent=executing&&activeEvent&&(eventEnemyIds.length===0||enemyVisibleFor(eventEnemyIds))?activeEvent:undefined
  const observedAssetIds=observedGroundSiteIdsAt(phase==='execute'&&!groundAssetsProjected?executionResult:undefined,seconds)
  const liveMapObservations=useMemo(()=>{
    if(phase!=='execute')return EMPTY_MAP_OBSERVATIONS
    const observations=squadrons.flatMap(squadron=>{
      const frame=friendlyProjections.get(squadron.id)?.frame
      if(!frame||frame.aircraft<=0||frame.mode==='recovered'||frame.mode==='trapped')return []
      return [{position:frame.position,radius:squadron.role==='recon'?2.7:1.45}]
    })
    return observations.length?observations:EMPTY_MAP_OBSERVATIONS
  },[friendlyProjections,phase,squadrons])
  const projectedPlayerAssets=playerAssets.map(asset=>executing&&!groundAssetsProjected?projectGroundAssetAt(asset,executionResult,seconds):asset)
  const displayedPlayerAssets=projectedPlayerAssets.filter(asset=>asset.health>0)
  const visibleEnemyAssets=assets.flatMap(asset=>{
    const site=projectEnemyGroundSite(asset,executing&&!groundAssetsProjected?executionResult:undefined,seconds,observedAssetIds.has(asset.id))
    return site?[reportedEnemyAsset(site)]:[]
  })
  const displayedEnemyAssets=visibleEnemyAssets.filter(asset=>asset.health>0)
  const groundDamage=executionResult&&(executing||phase==='debrief')
    ? groundDamageAt([...playerAssets,...visibleEnemyAssets],executionResult.combatSequences,executing?seconds:executionResult.duration)
    : []
  const struckSiteIds=new Set(groundDamage.map(damage=>damage.site.id))
  const scorchedSites=[...projectedPlayerAssets,...visibleEnemyAssets].filter(asset=>
    asset.health<asset.maxHealth&&(asset.health>0||struckSiteIds.has(asset.id)))
  const persistentSmoke:GroundDamageVisual[]=displayedPlayerAssets.filter(asset=>asset.smoking&&!struckSiteIds.has(asset.id)).map(site=>({
    site,impactAt:0,damage:site.maxHealth-site.health,severity:Math.max(0,Math.min(1,1-site.health/site.maxHealth)),
  }))
  const recoveryById=useMemo(()=>new globalThis.Map((executionResult?.recoveryOutcomes??[]).map(outcome=>[outcome.formationId,outcome])),[executionResult])
  const friendlyDefenseSites=phase==='deploy'&&positionedPlacementIds
    ? displayedPlayerAssets.filter(asset=>positionedPlacementIds.includes(asset.id))
    : displayedPlayerAssets
  const constructionPoint=construction?.placement??constructionHover
  const defenseConstruction=construction?.kind==='sam'||construction?.kind==='aaa'||construction?.kind==='radar'
  const previewDefenseSite:Asset|undefined=constructionPoint&&construction&&defenseConstruction&&construction.isValid(constructionPoint)
    ? {id:'construction-preview',kind:construction.kind,position:constructionPoint,health:100,maxHealth:100,intel:'confirmed',confidence:100,hidden:false,struck:false}:undefined
  const selectedDefenseId=phase==='adapt'?economySelectionId:selectedAssetId
  const inspectedEnemyDefense=phase==='deploy'||phase==='debrief'?undefined:displayedEnemyAssets.find(asset=>asset.id===selectedDefenseId)
  const selectFriendlyAsset=(asset:Asset)=>{
    const airfield=asset.kind==='base'||asset.kind==='fob'
    if(phase==='deploy'){onPlacementSelect?.(asset.id);return}
    if(phase==='plan'&&routePlanningEnabled){
      if(airfield&&roleEditsWaypoints){onPlanningRecoverySelect?.(asset.id);return}
      onAssetInspect?.(asset.id)
      return
    }
    if(phase==='plan'&&airfield)onPlanningBaseSelect?.(asset.id)
    if(phase==='execute'&&airfield)onExecutionBaseSelect?.(asset.id)
    if(phase==='adapt'){if(!construction)onEconomySelect?.(asset.id);return}
    if(!construction)onAssetInspect?.(asset.id)
  }
  const selectEnemyAsset=(asset:Asset)=>{
    if(asset.hidden||asset.intel==='unknown')return
    if(phase==='plan'&&selectingGroundTarget){
      if(asset.intel==='confirmed'&&asset.health>0)onGroundTargetSelect?.(asset.id)
      return
    }
    if(phase!=='deploy')onAssetInspect?.(asset.id)
  }
  const mapPoint=(e:{ray:THREE.Ray;point:THREE.Vector3}):Point=>{
    const hit=e.ray.intersectPlane(groundPlane,new THREE.Vector3())
    return hit?[hit.x,hit.z]:[e.point.x,e.point.z]
  }
  const down=(event:ThreeEvent<PointerEvent>)=>{
    if(phase!=='adapt'||!construction)return
    event.stopPropagation()
    const point=snapToHex(mapPoint(event))
    construction.onStage(point)
    setConstructionHover(point)
  }
  const startDraft=()=>{
    if(!draft.current.length)draft.current=(editPath?.length?editPath:[routeOrigin??playerBase]).map(point=>[...point] as Point)
  }
  const selectWaypoint=(routeIndex:number)=>{
    startDraft()
    setActiveWaypoint(current=>current===routeIndex?undefined:routeIndex)
  }
  const applyDraft=(next:Point[])=>{
    const accepted=editingReturn?onReturnWaypoints?.(next.slice(1,-1)):onRoute(next)
    if(accepted===false)return false
    draft.current=next
    return true
  }
  const moveWaypoint=(routeIndex:number,point:Point)=>{
    startDraft()
    if(routeIndex<=0||routeIndex>=draft.current.length-Number(editingReturn||fixedTransitEnd||fixedProtectEnd))return false
    const next=draft.current.map(item=>[...item] as Point)
    next[routeIndex]=point
    if(!applyDraft(next))return false
    setActiveWaypoint(undefined)
    return true
  }
  const mapClick=(e:ThreeEvent<MouseEvent>)=>{
    if(e.delta>8)return
    if(phase==='deploy'){
      e.stopPropagation()
      onPlace(placementId,snapToHex(mapPoint(e)))
      return
    }
    if(aaaPlacement){
      e.stopPropagation()
      aaaPlacement.onStage(snapToHex(mapPoint(e)))
      return
    }
    if(phase!=='plan'||!routePlanningEnabled||!roleEditsWaypoints)return
    e.stopPropagation()
    const point=mapPoint(e)
    if(activeWaypoint===undefined){
      const field=nearbyRecoveryFob(playerAssets,point)
      if(field){onPlanningRecoverySelect?.(field.id);return}
    }
    startDraft()
    if(activeWaypoint!==undefined&&activeWaypoint<draft.current.length-Number(editingReturn||fixedTransitEnd||fixedProtectEnd)){moveWaypoint(activeWaypoint,point);return}
    if(activeWaypoint!==undefined)setActiveWaypoint(undefined)
    const fixedEnd=editingReturn||fixedTransitEnd||fixedProtectEnd||selected.mission==='base-strike'
    const limit=editingReturn?MAX_RECOVERY_WAYPOINTS+2:fixedEnd?7:selected.role==='bomber'?12:6
    if(draft.current.length>=limit||(fixedEnd&&draft.current.length<2))return
    const bomberReleaseIndices=selected.role==='bomber'&&!editingReturn
      ?new Set((selected.bombingTargets??[]).map(target=>target.routeIndex))
      :undefined
    const lastReleaseIndex=bomberReleaseIndices?.size
      ?Math.max(...bomberReleaseIndices)
      :undefined
    const next=selected.role==='bomber'&&!editingReturn&&lastReleaseIndex!==undefined
      ?[...draft.current.slice(0,lastReleaseIndex),point,...draft.current.slice(lastReleaseIndex)]
      :fixedEnd?[...draft.current.slice(0,-1),point,draft.current.at(-1)!]:[...draft.current,point]
    applyDraft(next)
  }
  const mapMove=(event:ThreeEvent<PointerEvent>)=>{
    if(phase!=='adapt'||!construction||construction.placement)return
    const next=snapToHex(mapPoint(event))
    setConstructionHover(current=>current?.[0]===next[0]&&current?.[1]===next[1]?current:next)
  }
  const bomberReleaseIndices=new Map((selected.bombingTargets??[]).map((target,index)=>[target.routeIndex,index+1]))
  const editableWaypoints=editingReturn?(recoveryRoute??[]).slice(1,-1).map((position,index)=>({position,routeIndex:index+1,label:`R${index+1}`,release:false}))
    :!roleEditsWaypoints||selected.protectedTargetId?[]
    :selected.mission==='base-strike'?selected.routeIngress.slice(1).map((position,index,array)=>({position,routeIndex:index+1,label:index===array.length-1?'S':String(index+1),release:index===array.length-1}))
    :selected.routeIngress.slice(1,fixedTransitEnd||fixedProtectEnd&&protectIndex===undefined?-1:undefined)
      .map((position,index)=>({position,routeIndex:index+1,label:bomberReleaseIndices.has(index+1)?`B${bomberReleaseIndices.get(index+1)}`:fixedProtectEnd&&index+1===protectIndex?'P':String(index+1),release:bomberReleaseIndices.has(index+1)}))
  return <AircraftSilhouette value={silhouette}>
    <CameraRig phase={phase} friendlyTerritory={resolvedTerritory} planningBounds={resolvedPlanningBounds} presentationBounds={resolvedPresentationBounds} focusPoint={cameraFocus} focusRequestKey={focusRequestKey} focusZoom={focusZoom} followKey={followId} poseMemory={poseMemory}/>
    <color attach="background" args={['#101b20']}/><fog attach="fog" args={['#101b20',34,60]}/>
    <hemisphereLight args={['#c8e3f5','#515d4d',1.65]}/>
    <directionalLight position={[-7,8,5]} color="#ffe8c6" intensity={2.5} castShadow shadow-mapSize={[1024,1024]} shadow-autoUpdate={phase!=='execute'} shadow-needsUpdate/>
    <TerrainRelief geometry={reliefGeometry}/>
    <FogOfWar geometry={reliefGeometry} mappedAreas={mappedAreas} observations={liveMapObservations} presentationBounds={resolvedPresentationBounds} friendlyTerritory={resolvedTerritory}/>
    {executing && trackedAirborne && friendlyFollowFrame && trackedSensorRange!==undefined ?
      <TrackedSensorSweep key={followId} geometry={reliefGeometry} radius={trackedSensorRange}
        frame={friendlyFollowFrame} track={friendlyFollowTrack} seconds={seconds} sceneClock={sceneClock}/> : null}
    {placementValidator?<HexOverlay bounds={resolvedPlanningBounds} isValid={placementValidator} color="#8bf5f7" opacity={.64}/>:null}
    <TerritoryOverlay territory={executing?friendlyTerritoryForAssets(resolvedTerritory,displayedPlayerAssets):resolvedTerritory} showBorders={showTerritoryBorders} showFobPlacementReach={phase==='adapt'&&construction?.kind==='fob'}/>{phase==='deploy'&&placement?<PlacementHex position={placement.position} placed={positionedPlacementIds?.includes(placement.id)??false}/>:null}{construction&&constructionPoint?<ConstructionPlacementGhost kind={construction.kind} position={constructionPoint} valid={construction.isValid(constructionPoint)}/>:null}
    {aaaOrigin?<group position={to3(aaaOrigin,.17)}>
      <Ring radius={.54} color="#a9eee9" opacity={.48} dashed lineWidth={1.5}/>
    </group>:null}
    {phase!=='debrief'?<FriendlyDefenseCoverage sites={friendlyDefenseSites} preview={previewDefenseSite} focusedId={selectedDefenseId}
      movedId={aaaMovedId} deploying={phase==='deploy'} overview={showDefenseCoverage}/>:null}
    {inspectedEnemyDefense?<SurveyedCoverage asset={inspectedEnemyDefense}/>:null}
    {protectPreview?<ProtectArea center={protectPreview.center} radius={protectPreview.radius} showLabel/>:null}
    {searchZone && <group position={to3(searchZone.position,.12)}>
      <Ring radius={searchZone.radius} color="#ffbd58" opacity={1} dashed={false} lineWidth={3}/>
      <Billboard position={[0,.3,-searchZone.radius]}>
        <Text fontSize={.36} color="#ffca73" outlineWidth={.035} outlineColor="#091720" material-depthTest={false}>{searchZone.label??'SEARCH ZONE'}</Text>
      </Billboard>
    </group>}
    {protectHintPoint&&(!usingTouch||!protectPreview||protectPreview.atLimit)?<Billboard position={to3(protectHintPoint,.82)} follow lockZ={false}><Text fontSize={.29} color="#bafff7" anchorX="center" anchorY="bottom" outlineWidth={.02} outlineColor="#142a28">{protectHint}</Text></Billboard>:null}
    {assignedStrike?<StrikeReleasePreview center={assignedStrike.position}/>:null}
    {assignedBombingTargets.map(({assignment,index,asset})=><StrikeReleasePreview key={`bomb-release-${assignment.targetId}`} center={asset.position} range={groundAttackProfile(selected).releaseRange} label={`BOMB RELEASE ${index+1} · ${groundAttackProfile(selected).releaseRange} UNITS`}/>)}
    {displayedPlayerAssets.map(a=>{const chosen=a.id===selectedAssetId||phase==='deploy'&&a.id===placementId||phase==='plan'&&a.id===planningBaseId||phase==='execute'&&a.id===executionBaseId||phase==='adapt'&&a.id===economySelectionId;return a.kind==='base'||a.kind==='fob'||a.kind==='decoy'?<Runway key={a.id} asset={a} selected={chosen} onSelect={()=>selectFriendlyAsset(a)}/>:<Defense key={a.id} asset={a} executing={executing} enemy={false} selected={chosen} slide={phase==='plan'&&!lockedPlan&&a.kind==='aaa'} missiles={samStatusForPhase(a.id,phase,executionResult?.weaponEffects,seconds,a).remaining} onSelect={()=>selectFriendlyAsset(a)}/>})}
    {phase==='plan'||phase==='adapt'&&showResupplyAircraft ? <AirfieldAircraft key={phase}
      rosterId={rosterId} phoneRoster={phoneRoster} onOpenBase={phase==='plan'&&!lockedPlan||phase==='adapt'&&showResupplyAircraft?onPlanningBaseSelect:undefined}
      assets={playerAssets} squadrons={squadrons} selectedId={phase==='adapt'?economySelectionId:lockedPlan||routePlanningEnabled?selectedId:undefined}
      plannedIds={plannedFormationIds} repairIds={resupplyRepairIds} mode={phase==='adapt'?'service':lockedPlan?'review':'plan'}
      onSelect={phase==='adapt'?onEconomyFormationSelect:onPlanningFormationSelect}/> : null}
    {displayedEnemyAssets.map(a=>{const chosen=a.id===selectedAssetId||selectingGroundTarget&&a.intel==='confirmed'||a.id===assignedStrike?.id||assignedBombingTargets.some(item=>item.asset.id===a.id);return (a.kind==='base'||a.kind==='fob'||a.kind==='decoy')&&a.intel!=='unknown'?<Runway key={a.id} asset={a} enemy selected={chosen} onSelect={()=>selectEnemyAsset(a)}/>:<Defense key={a.id} asset={a} executing={executing} selected={chosen} missiles={samStatusForPhase(a.id,phase,executionResult?.weaponEffects,seconds,a).remaining} onSelect={()=>selectEnemyAsset(a)}/>})}
    <GroundSiteLabels sites={[...displayedPlayerAssets.map(asset=>({asset,enemy:false})),...displayedEnemyAssets.map(asset=>({asset,enemy:true}))].flatMap(({asset,enemy})=>{
      const data=assetCardData(asset,enemy,phase,executionResult,seconds)
      if(!data)return []
      const bombIndex=assignedBombingTargets.findIndex(item=>item.asset.id===asset.id)
      const strikeAssigned=enemy&&asset.id===assignedStrike?.id
      const targeting=enemy&&selectingGroundTarget&&asset.intel==='confirmed'
      const action=strikeAssigned?'Strike set':bombIndex>=0?`Bomb ${bombIndex+1}`:targeting?selected.role==='bomber'?'Bomb':'Strike':undefined
      const readyForStrike=routePlanningEnabled||plannedFormationIds.includes(selected.id)
      const estimateTarget=strikeAssigned?assignedStrike:bombIndex>=0?assignedBombingTargets[bombIndex]?.asset:undefined
      const strikeTip=enemy&&readyForStrike&&estimateTarget?.id===asset.id
        ?`EST. DAMAGE\n−${Math.min(Math.round(asset.health),groundAttackDamage(selected,asset.kind,groundAttackStrength(selected)))}`
        :undefined
      return [{
        asset, data, action, strikeTip,
        radarLinked:showDefenseCoverage&&phase!=='debrief'&&!enemy&&
          Boolean(effectiveDefenseProfile(asset,friendlyDefenseSites)?.radarLinks.length),
        color:enemy?asset.intel==='confirmed'?hostileTeamColor:amber:friendlyTeamColor,
        selected:asset.id===selectedAssetId||phase==='deploy'&&asset.id===placementId,
        assigned:strikeAssigned||bombIndex>=0,
        slide:!enemy&&asset.kind==='aaa'&&phase==='plan'&&!lockedPlan,
        belowBadge:!enemy&&(phase==='plan'||phase==='adapt'&&showResupplyAircraft),
        onSelect:()=>enemy?selectEnemyAsset(asset):selectFriendlyAsset(asset),
      }]
    })}/>

    {phase==='plan'&&(showMissionPreview||plannedFormationIds.includes(selected.id))&&selected.route.length>=2&&!selected.protectedTargetId&&!protectPreview?<FighterOrderOverlay squadron={selected} protectedPosition={selected.protectedPoint} showLabels={!armedProtectPoint}/>:phase==='execute'&&followId&&!followingDogfight?squadrons.filter(s=>s.id===followId).map(s=>{const protectedId=s.protectedTargetId;const protectedPosition=protectedId?friendlyProjections.get(protectedId)?.frame.position:s.protectedPoint;return <FighterOrderOverlay key={s.id} squadron={s} protectedPosition={protectedPosition}/>}):null}
    {phase==='plan'&&routePlanningEnabled?editableWaypoints.map(({position,routeIndex,label,release})=><RouteWaypoint key={`${selected.id}-waypoint-${routeIndex}`} position={position} index={label} release={release} returnLeg={editingReturn} protectHandle={routeIndex===protectIndex} selected={activeWaypoint===routeIndex} onSelect={()=>selectWaypoint(routeIndex)} onMove={point=>moveWaypoint(routeIndex,point)}/>):null}
    {phase==='plan'&&showMissionPreview&&selected.mission==='base-strike'&&selected.routeIngress.length>=2?<><group position={to3(selected.routeIngress[0],.18)}><Ring radius={.3} color="#7ceaf0" opacity={.9}/><Text position={[0,.35,0]} fontSize={.2} rotation={[-Math.PI/2,0,0]} color="#7ceaf0">TAKEOFF · FIXED</Text></group><Billboard position={to3([selected.routeIngress.at(-1)![0],selected.routeIngress.at(-1)![1]+.38],.19)} follow lockZ={false}><Text fontSize={.17} color="#edc16d" anchorX="center" outlineWidth={.012} outlineColor="#21190a">{editingReturn||lockedPlan?'STRIKE POINT':'STRIKE POINT · DRAG TO MOVE'}</Text></Billboard></>:null}
    {phase==='plan'&&(routePlanningEnabled||showMissionPreview)?<Route squadron={selected} selected packageReview={packageReview} showPattern={false} returnRoute={recoveryRoute} escortRoute={showMissionPreview&&escortPreview?.targetId===selected.id} recoveryLabel={showMissionPreview&&planningRecoveryFieldId?playerAssets.find(asset=>asset.id===planningRecoveryFieldId)?.name??'HOME BASE':undefined}/>:phase==='execute'&&followId&&!followingDogfight?squadrons.filter(s=>s.id===followId).map(s=>{
      const field=playerAssets.find(asset=>asset.id===(recoveryById.get(s.id)?.plannedFieldId??s.plannedRecoveryFieldId))
      const end=s.route.at(-1)
      const returnRoute=field&&end&&s.recoveryWaypoints?.length?recoveryPath(end,field.position,s.recoveryWaypoints):undefined
      return <Route key={s.id} squadron={s} selected returnRoute={returnRoute} recoveryLabel={field?.name}/>
    }):null}
    {phase==='plan'&&(showMissionPreview||plannedFormationIds.includes(selected.id))&&selected.protectedTargetId&&escortPreview?.targetId===selected.protectedTargetId?squadrons.filter(s=>s.id===selected.protectedTargetId).map(s=><Route key={`${s.id}-escort-preview`} squadron={s} selected={false} showPattern={false} escortRoute/>):null}
    {visibleFlights.map(({ flight, frame, contact, track, motion, cardRow }) => {
      const initialStrength = track?.frames[0]?.strength
      const plannedFieldId = recoveryById.get(flight.id)?.plannedFieldId
      const status = 'initialAircraft' in flight ? enemyStatusAt(flight, frame, initialStrength) : friendlyStatusAt(flight, frame, initialStrength)
      return <Flight key={flight.id} flight={flight} frame={frame} contact={contact} track={track} sceneClock={sceneClock}
        authoritativeSeconds={seconds} status={status} activeEvent={visibleActiveEvent} selected={inspectedFlightId === flight.id}
        onInspect={() => onFlightInspect?.(flight.id)} openingPosition={openingPositions?.get(flight.id)}
        dogfight={motion} cardRow={cardRow} friendlyTeamColor={friendlyTeamColor} hostileTeamColor={hostileTeamColor}
        recoveryLabel={!contact && plannedFieldId ? playerAssets.find(asset => asset.id === plannedFieldId)?.name ?? 'HOME BASE' : undefined}/>
    })}
    {phase==='execute'?executionResult?.reinforcementCalls.map(call=><ReinforcementFlight key={call.id} call={call} progress={progress}/>):null}
    {executing?(executionResult?.combatSequences??[]).filter(sequence=>
      seconds>=sequence.start&&seconds<=sequence.end+(sequence.kind==='dogfight'?.7:0)&&enemyVisibleFor(sequence.participantIds)
    ).map(sequence=><ActiveSequenceVisual key={sequence.id} sequence={sequence} seconds={seconds} sceneClock={sceneClock}/>):null}
    {phase==='execute'?(executionResult?.activeDogfights??[]).filter(item=>enemyVisibleFor(item.participantIds)&&!(executionResult?.combatSequences??[]).some(sequence=>sequence.id===item.id)).map(item=><ActiveDogfightVisual key={item.id} engagement={item}/>):null}
    {phase==='execute'?replayWeaponEffects.flatMap(rawEffect=>{
      const site=rawEffect.kind==='aaa'&&!groundAssetsProjected?assets.find(asset=>asset.id===rawEffect.sourceId):undefined
      const hiddenSource=site?.lastObservedPosition&&!sameSitePosition(site.lastObservedPosition,site.position)
        &&!observedGroundSiteIdsAt(executionResult,rawEffect.start).has(site.id)
      const effect=hiddenSource?{...rawEffect,sourceId:'hostile-aircraft',from:rawEffect.to}:rawEffect
      if(!visibleWeaponEndpoint(effect.sourceId)||(!weaponVisibleAt(effect,sceneClock.time)&&!weaponVisibleAt(effect,seconds)))return []
      const targetAuthorized=visibleWeaponEndpoint(effect.targetId)
      const launchOnly=effect.launchOnly||(!targetAuthorized&&effect.kind==='aaa'&&playerAssets.some(asset=>asset.id===effect.sourceId))
      if(!targetAuthorized&&!launchOnly)return []
      const targetProjection=hostileProjections.get(effect.targetId)
      const display=weaponDisplay(effect,launchOnly)
      if(display==='impact'&&(effect.kind==='bomb'||effect.kind==='air-to-ground-missile'))return []
      const targetTrack=display==='full'&&(effect.kind==='sam'||effect.kind==='aaa')?unitTrackFor(executionResult,effect.targetId):undefined
      const hostileSource=hostileFlightIds.has(effect.sourceId)||assets.some(asset=>asset.id===rawEffect.sourceId)||effect.sourceId==='hostile-aircraft'
      const dogfightTarget = dogfights.get(effect.targetId)
      const shot = display === 'full' ? dogfightShot(effect, dogfights.get(effect.sourceId), dogfightTarget) : effect
      return <WeaponEffectVisual key={effect.id} effect={shot} dogfightTarget={dogfightTarget} seconds={seconds} sceneClock={sceneClock} targetTrack={targetTrack} targetContactStart={targetProjection?.visibleSince} display={display} hostile={hostileSource}/>
    }):null}
    {scorchedSites.map(site=><GroundScorch key={site.id} site={site}/>)}
    {groundDamage.map(damage=><GroundDamageEffect key={damage.site.id} damage={damage} sceneClock={sceneClock} debrief={phase==='debrief'}/>)}
    {persistentSmoke.map(damage=><GroundDamageEffect key={`smoke-${damage.site.id}`} damage={damage} sceneClock={sceneClock} debrief={phase==='debrief'} persistent/>)}
    {phase==='debrief'&&executionResult?<DebriefMapOverlay sites={debriefSites} focusPoint={focusPoint} focusedEvent={focusedDebriefEvent} onFocus={onDebriefFocus}/>:null}
    <mesh position={[presentationCenter[0],.001,presentationCenter[1]]} rotation={[-Math.PI/2,0,0]} onPointerDown={down} onPointerMove={mapMove} onClick={mapClick} onPointerLeave={()=>setConstructionHover(undefined)}><planeGeometry args={[boundsWidth(resolvedPresentationBounds),boundsDepth(resolvedPresentationBounds)]}/><meshBasicMaterial transparent opacity={0} depthWrite={false}/></mesh>
  </AircraftSilhouette>
}
const clamp01=(value:number)=>Math.max(0,Math.min(1,value))

export const Battlefield=memo(function Battlefield({cameraMemory,projection,...props}:BattlefieldProps){
  const localPoseMemory=useRef<CameraPoseSnapshot|undefined>(undefined)
  return <Canvas orthographic shadows="basic" dpr={props.phase==='execute'?1:PLANNING_DPR} gl={{antialias:true,stencil:true,powerPreference:'high-performance'}}>
    <BattlefieldScene {...props} poseMemory={cameraMemory??localPoseMemory}/>
    {projection && <MapAnchorTracker projection={projection}/>}
  </Canvas>
})
