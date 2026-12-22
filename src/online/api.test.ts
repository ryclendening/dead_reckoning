import { describe, expect, it, vi } from 'vitest'
import { handleOnlineRequest, type MatchStore } from './api'
import { applyOnlineAction, newOnlineMatch, playerView, type OnlineMatch } from './match'
import { unpackDisplayTerrain } from './displayTerrain'
import type { OnlineAction, OnlineEntry, OnlineOrder, OnlineResponse } from './protocol'
import { generateRouteTemplate, protectOrbit } from '../game/routeTemplates'
import { deriveRecoveryPlanningView } from '../game/forwardBasing'
import { flightRangeFor } from '../game/flightRules'
import { CAMPAIGN_ROUND_LIMIT } from '../game/campaign'
import { FORMATION_PRICES, LOGISTICS_EFFECTS } from '../game/economyRules'
import { AAA_RELOCATION_ENABLED } from '../game/aaaRelocation'
import { OPENING_LOGISTICS } from '../game/openingForces'
import { axialToPoint, snapToHex } from '../game/hex'
import type { Point } from '../game/types'

function fixture() {
  const games = new Map<string, OnlineMatch>()
  const store: MatchStore = {
    async get(id) { return structuredClone(games.get(id)) },
    async findByInvite(invite) { return structuredClone([...games.values()].find(game => game.invite === invite)) },
    async create(game) {
      if (games.has(game.id) || [...games.values()].some(existing => existing.invite === game.invite)) return false
      games.set(game.id, structuredClone(game))
      return true
    },
    async replace(game, version) {
      if (games.get(game.id)?.version !== version) return false
      games.set(game.id, structuredClone(game))
      return true
    },
  }
  const request = (path: string, body?: unknown, token?: string) => handleOnlineRequest(new Request(
    'https://game.example/api/online/' + path,
    { method: body === undefined ? 'GET' : 'POST',
      headers: token ? { authorization: 'Bearer ' + token } : {},
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
  ), store)
  return { request, store }
}

const hostToken = 'a'.repeat(64)
const guestToken = 'b'.repeat(64)
async function fetchEntry(response: Promise<Response>): Promise<OnlineEntry> {
  const result = await response
  expect(result.ok).toBe(true)
  return result.json()
}

function plannedOrder(player: OnlineResponse, destination: Point): OnlineOrder {
  const match = player.view.match
  const recon = match.squadrons.find(squadron => squadron.role === 'recon')!
  const home = match.playerAssets.find(asset => asset.kind === 'base')!
  const generated = generateRouteTemplate({
    template: 'search-area', ingress: [home.position, destination],
    maxDistance: flightRangeFor(recon), bounds: match.world.presentationBounds,
  })
  const recovery = deriveRecoveryPlanningView(match, recon.id, generated.route, flightRangeFor(recon))!
  return { id: recon.id, mission: 'search-area', route: recovery.normalizedRoute, routeIngress: generated.ingress,
    plannedRecoveryFieldId: recovery.intendedField.id, reconPosture: 'conservative' }
}

describe('invite-only online campaign API', () => {
  it('shares relief across seats without changing private deployment or surveyed terrain', () => {
    const game = newOnlineMatch('0'.repeat(32), hostToken, 'ABCD2345', 123)
    const host = playerView(game, 0)
    const guest = playerView(game, 1)
    expect(host.displayTerrain).toBe(guest.displayTerrain)
    const display = unpackDisplayTerrain(host.displayTerrain)!
    const source = game.seats[0].match.world.terrain!
    expect(display.cells).toEqual(source.cells)
    expect(host.match.world.terrain!.cells.length).toBeLessThan(display.cells.length)
    expect(host.match.world.seed).toBe(0)
    expect(host.match.enemyAssets).toEqual([])
    expect(host.match.world.friendlyTerritory.center).not.toEqual(guest.match.world.friendlyTerritory.center)
  })

  it('parses bomber orders but rejects malformed release indices at the server boundary', async () => {
    const {request,store}=fixture()
    const host=await fetchEntry(request('matches',{token:hostToken}))
    const game=(await store.get(host.view.matchId))!
    const match=game.seats[0].match;match.phase='plan'
    const home=match.playerAssets.find(asset=>asset.kind==='base')!
    const target={...match.playerAssets.find(asset=>asset.kind==='sam')!,id:'e-sam',position:[home.position[0]+5,home.position[1]] as Point,intel:'confirmed' as const,confidence:100,hidden:false}
    match.enemyAssets=[target]
    const source=match.squadrons[0]
    const bomber={...source,id:'blue-bomber',role:'bomber' as const,aircraftTypeId:'bomber',mission:'bomb' as const,
      route:[home.position,target.position,home.position],routeIngress:[home.position,target.position,home.position],plannedRecoveryFieldId:home.id,
      bombingTargets:[{targetId:target.id,routeIndex:1}]}
    match.squadrons.push(bomber)
    await store.replace(game,game.version)
    const response=await request(`matches/${host.view.matchId}/commands`,{
      id:'a'.repeat(16),revision:game.seats[0].revision,
      action:{type:'lock-plan',orders:[{id:bomber.id,mission:'bomb',route:bomber.route,routeIngress:bomber.routeIngress,
        plannedRecoveryFieldId:home.id,bombingTargets:[{targetId:target.id,routeIndex:0}]}]},
    },hostToken)
    expect(response.status).toBe(400)
  })

  it('locks only confirmed bomber targets and preserves ordered release anchors', () => {
    const game=newOnlineMatch('0'.repeat(32),hostToken,'ABCD2345',123)
    const match=game.seats[0].match;match.phase='plan'
    const home=match.playerAssets.find(asset=>asset.kind==='base')!
    const targets=[
      {...match.playerAssets.find(asset=>asset.kind==='sam')!,id:'e-sam',position:[home.position[0]+5,home.position[1]] as Point,intel:'confirmed' as const,confidence:100,hidden:false},
      {...match.playerAssets.find(asset=>asset.kind==='aaa')!,id:'e-aaa',position:[home.position[0]+10,home.position[1]] as Point,intel:'confirmed' as const,confidence:100,hidden:false},
    ]
    match.enemyAssets=targets
    const source=match.squadrons.find(squadron=>squadron.role==='fighter')!
    const route:Point[]=[home.position,targets[0].position,targets[1].position,home.position]
    const bomber={...source,id:'blue-bomber',callsign:'BOMBER 1',role:'bomber' as const,aircraftTypeId:'bomber',mission:'bomb' as const,
      route,routeIngress:route,sortieOrdered:undefined,plannedRecoveryFieldId:home.id,
      bombingTargets:targets.map((target,index)=>({targetId:target.id,routeIndex:index+1}))}
    match.squadrons.push(bomber)
    const order:OnlineOrder={id:bomber.id,mission:'bomb',route,routeIngress:route,plannedRecoveryFieldId:home.id,bombingTargets:bomber.bombingTargets}
    applyOnlineAction(game,0,{type:'lock-plan',orders:[order]})
    expect(game.seats[0].match.squadrons.find(squadron=>squadron.id===bomber.id)).toMatchObject({mission:'bomb',bombingTargets:bomber.bombingTargets})

    const rejected=structuredClone(game);rejected.seats[0].locked=false
    const targetIndex=rejected.seats[0].match.enemyAssets.findIndex(asset=>asset.id===targets[0].id)
    rejected.seats[0].match.enemyAssets[targetIndex]={...rejected.seats[0].match.enemyAssets[targetIndex],intel:'probable',hidden:false}
    expect(()=>applyOnlineAction(rejected,0,{type:'lock-plan',orders:[order]})).toThrow('BOMBING TARGET MUST BE ALIVE AND CONFIRMED')
  })

  it('locks a Protect pattern over a FOB and validates outbound Transit only at its selected field', () => {
    const game=newOnlineMatch('0'.repeat(32),hostToken,'ABCD2345',123)
    const match=game.seats[0].match
    match.phase='plan'
    const home=match.playerAssets.find(asset=>asset.kind==='base')!
    const fob={...home,kind:'fob' as const,id:'p-fob-1',position:[home.position[0]+5,home.position[1]] as Point,basedFormationIds:[]}
    match.playerAssets.push(fob)
    const fighter=match.squadrons.find(formation=>formation.role==='fighter')!
    const generated=generateRouteTemplate({template:'defensive-cap',ingress:[home.position,fob.position],
      maxDistance:flightRangeFor(fighter),bounds:match.world.presentationBounds})
    const protect:OnlineOrder={id:fighter.id,mission:'defensive-cap',protectedPoint:fob.position,route:generated.route,
      routeIngress:generated.ingress,plannedRecoveryFieldId:'p-base'}
    const result=structuredClone(game)
    applyOnlineAction(result,0,{type:'lock-plan',orders:[protect]})
    expect(result.seats[0].match.squadrons.find(formation=>formation.id===fighter.id)).toMatchObject({
      mission:'defensive-cap',route:generated.route,plannedRecoveryFieldId:'p-base',
    })
    const drawnRadius=1.6
    const drawnIngress:Point[]=[home.position,[home.position[0]+1,home.position[1]+1],fob.position]
    const drawn:OnlineOrder={...protect,protectRadius:drawnRadius,routeIngress:drawnIngress,route:protectOrbit(drawnIngress,drawnRadius)}
    const drawnMatch=structuredClone(game)
    applyOnlineAction(drawnMatch,0,{type:'lock-plan',orders:[drawn]})
    expect(drawnMatch.seats[0].match.squadrons.find(formation=>formation.id===fighter.id)?.protectRadius).toBe(drawnRadius)
    expect(()=>applyOnlineAction(structuredClone(game),0,{type:'lock-plan',orders:[{...drawn,protectRadius:2}]}))
      .toThrow('ROUTE MUST FOLLOW THE ASSIGNED MISSION PATTERN')
    const route=[home.position,fob.position]
    const transit:OnlineOrder={id:fighter.id,mission:'transit',route,routeIngress:route,plannedRecoveryFieldId:home.id}
    expect(()=>applyOnlineAction(game,0,{type:'lock-plan',orders:[transit]})).toThrow('TRANSIT MUST END AT THE SELECTED AIRFIELD')
    const recon=match.squadrons.find(formation=>formation.role==='recon')!
    const transitOrders=[{...transit,plannedRecoveryFieldId:fob.id},{...transit,id:recon.id,plannedRecoveryFieldId:fob.id}]
    applyOnlineAction(game,0,{type:'lock-plan',orders:transitOrders})
    for(const id of [fighter.id,recon.id]) {
      expect(game.seats[0].match.squadrons.find(formation=>formation.id===id)).toMatchObject({mission:'transit',plannedRecoveryFieldId:fob.id})
    }
  })

  it('allocates exactly one guest seat and lets each device recover a lost entry response', async () => {
    const { request } = fixture()
    const host = await fetchEntry(request('matches', { token: hostToken }))
    expect(host.invite).toMatch(/^[2-9A-HJ-NP-Z]{8}$/)
    const retry = await fetchEntry(request('matches', { token: hostToken }))
    expect(retry.session).toEqual(host.session)
    expect(retry.invite).toBe(host.invite)
    const tokens = [guestToken, 'c'.repeat(64)]
    const responses = await Promise.all(tokens.map(token => request('join', { token, invite: ` ${host.invite!.toLowerCase()} ` })))
    expect(responses.map(result => result.status).sort()).toEqual([200, 409])
    const guest = await responses.find(response => response.ok)!.json() as OnlineEntry
    expect((await fetchEntry(request('join', { token: guest.session.token, invite: host.invite }))).session).toEqual(guest.session)
    expect(guest.invite).toBeUndefined()
    expect((await request('matches/' + host.session.matchId)).status).toBe(404)
    expect((await request('matches/' + host.session.matchId, undefined, 'd'.repeat(64))).status).toBe(404)
  })

  it('retries an invite collision without changing the host session', async () => {
    const { request, store } = fixture()
    const create = vi.spyOn(store, 'create').mockResolvedValueOnce(false)
    const host = await fetchEntry(request('matches', { token: hostToken }))
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[0][0].id).toBe(host.session.matchId)
    expect(host.invite).toBe(create.mock.calls[1][0].invite)
  })

  it('still accepts a legacy invite issued by an older server', async () => {
    const { request, store } = fixture()
    const legacyInvite = 'abcdef0123456789'.repeat(2)
    const game = newOnlineMatch('0'.repeat(32), 'f'.repeat(64), legacyInvite, 123)
    await store.create(game)
    const guest = await fetchEntry(request('join', { token: guestToken, invite: legacyInvite.toUpperCase() }))
    expect(guest.session.matchId).toBe(game.id)
    expect(guest.view.joined).toBe(true)
  })

  it.each(['local', 'forward'] as const)('locks a private %s AAA move and applies it once when both ground-only packages lock', async (kind) => {
    const { request, store } = fixture()
    const host = await fetchEntry(request('matches', { token: hostToken }))
    await fetchEntry(request('join', { token: guestToken, invite: host.invite }))
    const game = (await store.get(host.session.matchId))!
    const [owner, opponent] = game.seats
    const [x, z] = owner.match.world.friendlyTerritory.center
    const hex = (q: number, r: number) => {
      const [dx, dz] = axialToPoint(q, r)
      return snapToHex([x + dx, z + dz])
    }
    const direction = x < 0 ? 1 : -1
    const original = hex(0, 2), position = kind === 'forward' ? hex(6 * direction, 0) : hex(1, 1)
    for (const seat of game.seats) {
      seat.match.phase = 'plan'
      seat.match.round = 2
      seat.match.setup = undefined
      seat.match.playerAssets = seat.match.playerAssets.filter(asset => asset.kind === 'base' || asset.kind === 'aaa')
      seat.match.world.terrain = undefined
    }
    const home = owner.match.playerAssets.find(asset => asset.kind === 'base')!
    home.position = hex(0, 0)
    const forward = { ...home, id: 'p-fob', kind: 'fob' as const, position: hex(4 * direction, 0),
      operational: false, capacity: 2, basedFormationIds: [] }
    if (kind === 'forward') owner.match.playerAssets.push(forward)
    const battery = owner.match.playerAssets.find(asset => asset.kind === 'aaa')!
    Object.assign(battery, { position: original, health: 62, upgrades: ['aaa-range'] })
    opponent.match.enemyAssets = [{ ...battery, id: 'opponent:p-aaa', observedRound: 1 }]
    expect(await store.replace(game, game.version)).toBe(true)

    const endpoint = 'matches/' + game.id
    const send = (id: number, revision: number, action: unknown, token: string) =>
      request(endpoint + '/commands', { id: id.toString().padStart(16, '0'), revision, action }, token)
    const action = { type: 'lock-plan', orders: [], aaaMove: { assetId: battery.id, position } }
    expect((await send(1, owner.revision, { ...action, aaaMove: [action.aaaMove, action.aaaMove] }, hostToken)).status).toBe(400)
    expect((await send(2, owner.revision, { ...action, aaaMove: { assetId: 'p-base', position } }, hostToken)).status).toBe(400)
    if (!AAA_RELOCATION_ENABLED) {
      expect((await send(3, owner.revision, action, hostToken)).status).toBe(400)
      return
    }

    if (kind === 'forward') {
      expect((await send(5, owner.revision, action, hostToken)).status).toBe(400)
      forward.operational = true
      expect(await store.replace(game, game.version)).toBe(true)
    }
    const locked = await fetchEntry(send(3, owner.revision, action, hostToken))
    expect(locked.view.locked).toBe(true)
    expect(locked.view.match.aaaMove).toEqual(action.aaaMove)
    expect(locked.view.match.playerAssets.find(asset => asset.id === battery.id)?.position).toEqual(original)
    const otherView = await fetchEntry(request(endpoint, undefined, guestToken))
    expect(otherView.view.match.aaaMove).toBeUndefined()
    expect(otherView.view.match.enemyAssets[0].position).toEqual(original)
    await fetchEntry(send(4, otherView.view.revision, { type: 'lock-plan', orders: [] }, guestToken))
    await fetchEntry(send(3, owner.revision, action, hostToken))
    const settled = await fetchEntry(request(endpoint, undefined, hostToken))
    expect(settled.view.match.aaaMove).toBeUndefined()
    expect(settled.view.match.phase).toBe('debrief')
    expect(settled.view.match.playerAssets.find(asset => asset.id === battery.id)).toMatchObject({
      position, health: 62, upgrades: ['aaa-range'],
    })
    expect(settled.view.match.logistics).toBe(owner.match.logistics + LOGISTICS_EFFECTS.baseIncome)
    const opponentSettled = await fetchEntry(request(endpoint, undefined, guestToken))
    expect(opponentSettled.view.match.enemyAssets[0].position).toEqual(original)
    expect(opponentSettled.view.match.lastResult?.groundReplay?.enemySightings).toEqual([])
  })

  it('plays a full ten-round campaign with private orders, concurrent locks and retry-safe settlement', async () => {
    const { request, store } = fixture()
    let a: OnlineResponse = await fetchEntry(request('matches', { token: hostToken }))
    const id = a.view.matchId
    let b: OnlineResponse = await fetchEntry(request('join', { token: guestToken, invite: a.invite }))
    let index = 0
    const endpoint = 'matches/' + id
    const next = (player: OnlineResponse, action: OnlineAction, token: string, command = (++index).toString().padStart(16, '0')) =>
      request(endpoint + '/commands', { id: command, revision: player.view.revision, action }, token)
    const get = async (token: string) => (await request(endpoint, undefined, token)).json() as Promise<OnlineResponse>
    const perform = async (response: Promise<Response>) => {
      const result = await response
      const json = await result.json()
      expect(result.ok, JSON.stringify(json.error)).toBe(true)
      return json as OnlineResponse
    }
    const deploy = async (player: OnlineResponse, token: string) => {
      const center = player.view.match.world.friendlyTerritory.center
      const placements = [[0, 0], [2, 0], [-2, 0], [0, 2]]
      for (let step = 0; step < placements.length; step++) {
        const [dq, dr] = placements[step]
        const assetId = ['p-base', 'p-radar', 'p-sam', 'p-aaa'][step]
        const offset = axialToPoint(dq, dr)
        player = await perform(next(player, { type: 'place', assetId, position: [center[0] + offset[0], center[1] + offset[1]] }, token))
      }
      return player
    }
    ;[a, b] = await Promise.all([deploy(a, hostToken), deploy(b, guestToken)])
    expect(a.view.match.enemyAssets).toEqual([])
    expect(b.view.match.enemyAssets).toEqual([])
    a = await perform(next(a, { type: 'lock-deploy' }, hostToken))
    expect(a.view.locked).toBe(true)
    b = await perform(next(b, { type: 'lock-deploy' }, guestToken))
    a = await get(hostToken)
    expect(a.view.match.phase).toBe('plan')
    expect(b.view.match.phase).toBe('plan')

    for (let round = 1; round <= CAMPAIGN_ROUND_LIMIT; round++) {
      const hold = { type: 'lock-plan' as const, orders: [] }
      const center = a.view.match.world.friendlyTerritory.center
      const returnPoint: Point = [center[0] + 1, center[1] - 1]
      const plan = round === 1 ? { type: 'lock-plan' as const, orders: [{
        ...plannedOrder(a, [center[0] + 1, center[1] + 1]), recoveryWaypoints: [returnPoint],
      }] } : hold
      if (round === 1) {
        const altered = structuredClone(plan)
        altered.orders[0].route = [center, center]
        expect((await next(a, altered, hostToken)).status).toBe(400)
        expect((await next(a, { type: 'lock-plan', orders: [{ ...plan.orders[0], mission: 'base-strike' }] }, hostToken)).status).toBe(400)
        expect((await next(a, { type: 'lock-plan', orders: [{ ...plan.orders[0], recoveryWaypoints: Array(6).fill(returnPoint) }] }, hostToken)).status).toBe(400)
        expect((await next(a, { type: 'lock-plan', orders: [{ ...plan.orders[0], recoveryWaypoints: [[500, 500]] }] }, hostToken)).status).toBe(400)
      }
      const aStart = a
      const hostCommand = 'committed-action-' + round
      if (round === 1) {
        const locked = await perform(next(a, plan, hostToken, hostCommand))
        expect(locked.view.locked).toBe(true)
        expect((await get(hostToken)).view.match.squadrons.find(formation => formation.id === plan.orders[0].id)).toMatchObject({
          route: plan.orders[0].route, recoveryWaypoints: [returnPoint],
        })
        expect((await get(guestToken)).view.opponentLocked).toBe(true)
        expect((await next(locked, hold, hostToken)).status).toBe(409)
        await perform(next(b, hold, guestToken))
      } else {
        await Promise.all([perform(next(a, plan, hostToken, hostCommand)), perform(next(b, hold, guestToken))])
      }
      ;[a, b] = await Promise.all([get(hostToken), get(guestToken)])
      for (const player of [a, b]) {
        expect(player.view.match.phase).toBe('debrief')
        expect(player.view.match.lastResult?.round).toBe(round)
        expect(player.view.match.logistics).toBe(OPENING_LOGISTICS + round * LOGISTICS_EFFECTS.baseIncome - (player === a && round > 1 ? FORMATION_PRICES.recon : 0))
        expect(player.view.match.economy.statement.find(entry => entry.id === `income-${round}-base`))
          .toMatchObject({ amount: 8, label: 'ROUND PAY' })
        expect(player.view.match.cpu).toBeUndefined()
        expect(player.view.match.lastResult?.cpuReport).toBeUndefined()
        expect(player.view.match.lastResult?.enemyFlights).toEqual([])
      }
      expect((await perform(next(aStart, plan, hostToken, hostCommand))).view.revision).toBe(a.view.revision)
      expect((await next(aStart, { type: 'debrief' }, hostToken, hostCommand)).status).toBe(409)
      expect((await next(aStart, { type: 'debrief' }, hostToken)).status).toBe(409)
      ;[a, b] = await Promise.all([
        perform(next(a, { type: 'debrief' }, hostToken)),
        perform(next(b, { type: 'debrief' }, guestToken)),
      ])
      if(round===1) {
        const action = { type:'purchase', actionId:'buy-recon', target:{ kind:'campaign', id:'campaign' } } as const
        const before = a
        a = await perform(next(before, action, hostToken, 'buy-recon-round-one'))
        const retry = await perform(next(before, action, hostToken, 'buy-recon-round-one'))
        expect(retry.view.match.squadrons).toEqual(a.view.match.squadrons)
        const home = a.view.match.playerAssets.find(asset => asset.kind === 'base')!
        expect(home.basedFormationIds).toContain(a.view.match.squadrons.at(-1)?.id)
        expect(a.view.match.squadrons.at(-1)).toMatchObject({ role:'recon', aircraft:4, route:[home.position] })
        expect((await get(guestToken)).view.match.squadrons).toHaveLength(3)
      }
      if (round < CAMPAIGN_ROUND_LIMIT) {
        ;[a, b] = await Promise.all([
          perform(next(a, { type: 'next-round' }, hostToken)),
          perform(next(b, { type: 'next-round' }, guestToken)),
        ])
      }
    }
    expect(a.view.match.phase).toBe('draw')
    expect(b.view.match.phase).toBe('draw')
    expect((await store.get(id))?.resolving).toBeUndefined()
  })

  it('retries a claim that expired before the round was published', async () => {
    const { request, store } = fixture()
    const host = await fetchEntry(request('matches', { token: hostToken }))
    const game = (await store.get(host.session.matchId))!
    const prior = game.version++
    game.resolving = { claim: 'expired', until: 0 }
    game.seats[1].tokenHash = 'joined'
    for (const seat of game.seats) {
      seat.locked = true
      seat.match.phase = 'plan'
      seat.match.squadrons = seat.match.squadrons.map(squadron => ({ ...squadron, sortieOrdered: false }))
    }
    expect(await store.replace(game, prior)).toBe(true)
    const response = await request('matches/' + game.id, undefined, hostToken)
    expect(response.status).toBe(200)
    const saved = (await store.get(game.id))!
    expect(saved.resolving).toBeUndefined()
    expect(saved.seats[0].match.lastResult?.round).toBe(1)
    expect(saved.seats[1].match.lastResult?.round).toBe(1)
  })
})
