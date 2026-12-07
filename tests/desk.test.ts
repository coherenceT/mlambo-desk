import { beforeEach, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { makeEnv } from './d1'

type Env = Parameters<typeof worker.fetch>[1]

let env: Env
let admin: string
let agent: string

const call = async (
  path: string,
  init: RequestInit = {},
  token: string | null = admin,
): Promise<{ status: number; body: any }> => {
  const headers = new Headers(init.headers)
  if (init.body) headers.set('content-type', 'application/json')
  if (token) headers.set('authorization', `Bearer ${token}`)
  const response = await worker.fetch(new Request(`http://desk.test${path}`, { ...init, headers }), env)
  const text = await response.text()
  let body: any = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: response.status, body }
}

const login = async (email: string) => {
  const res = await call('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'Desk2026!' }),
  })
  return res.body.token as string
}

beforeEach(async () => {
  env = makeEnv()
  admin = await login('admin@mlambo.example.com')
  agent = await login('sipho@mlambo.example.com')
})

describe('auth', () => {
  it('reports health', async () => {
    const res = await call('/api/health', {}, null)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, service: 'mlambo-desk' })
  })

  it('issues a session token and refuses a wrong password', async () => {
    expect(admin).toHaveLength(64)
    const bad = await call(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ email: 'admin@mlambo.example.com', password: 'wrong' }) },
      null,
    )
    expect(bad.status).toBe(401)
    // The same answer for an unknown account.
    const unknown = await call(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ email: 'nobody@example.com', password: 'Desk2026!' }) },
      null,
    )
    expect(unknown.body.message).toBe(bad.body.message)
  })

  it('refuses staff routes without a session', async () => {
    expect((await call('/api/tickets', {}, null)).status).toBe(401)
    expect((await call('/api/dashboard', {}, null)).status).toBe(401)
    expect((await call('/api/dashboard', {}, 'not-a-real-token')).status).toBe(401)
  })

  it('ends the session on logout', async () => {
    const token = await login('lebo@mlambo.example.com')
    expect((await call('/api/auth/me', {}, token)).status).toBe(200)
    await call('/api/auth/logout', { method: 'POST' }, token)
    expect((await call('/api/auth/me', {}, token)).status).toBe(401)
  })
})

describe('public help centre', () => {
  it('lists published articles only', async () => {
    const res = await call('/api/public/kb', {}, null)
    expect(res.status).toBe(200)
    const slugs = res.body.articles.map((a: { slug: string }) => a.slug)
    expect(slugs).toContain('reset-your-password')
    expect(slugs).not.toContain('export-data')
    expect(res.body.categories.length).toBeGreaterThan(1)
  })

  it('serves a published article and hides a draft', async () => {
    expect((await call('/api/public/kb/reset-your-password', {}, null)).status).toBe(200)
    expect((await call('/api/public/kb/export-data', {}, null)).status).toBe(404)
  })

  it('validates a new ticket and refuses a vague one', async () => {
    const res = await call(
      '/api/public/tickets',
      { method: 'POST', body: JSON.stringify({ subject: 'hi', description: 'short', requesterName: 'A', requesterEmail: 'nope' }) },
      null,
    )
    expect(res.status).toBe(422)
    expect(Object.keys(res.body.errors).sort()).toEqual(['description', 'requesterEmail', 'requesterName', 'subject'])
  })

  it('creates a ticket, stamps its clocks and links a known client', async () => {
    const res = await call(
      '/api/public/tickets',
      {
        method: 'POST',
        body: JSON.stringify({
          subject: 'Sync job stopped overnight',
          description: 'The nightly sync has not run since Tuesday and orders are queueing up.',
          requesterName: 'Nomsa Dlamini',
          requesterEmail: 'ops@harbourlogistics.example',
          category: 'Bug',
          priority: 'high',
        }),
      },
      null,
    )
    expect(res.status).toBe(201)
    expect(res.body.reference).toMatch(/^DSK-\d+$/)
    expect(res.body.priority).toBe('high')
    expect(res.body.dueFirstResponse < res.body.dueResolution).toBe(true)

    const listed = await call('/api/tickets?view=all&search=Sync%20job', {}, admin)
    const created = listed.body.tickets.find((t: { reference: string }) => t.reference === res.body.reference)
    expect(created.client).toBe('Harbour Logistics')
    expect(created.status).toBe('new')
    expect(created.firstResponseAt).toBeNull()
  })

  it('never lets a customer promote their own ticket to urgent', async () => {
    const res = await call(
      '/api/public/tickets',
      {
        method: 'POST',
        body: JSON.stringify({
          subject: 'Everything is on fire',
          description: 'Nothing works at all this morning and we cannot trade.',
          requesterName: 'Test User',
          requesterEmail: 'test@example.com',
          priority: 'urgent',
        }),
      },
      null,
    )
    expect(res.status).toBe(201)
    expect(res.body.priority).toBe('normal')
  })

  it('tracks a ticket only with the email on it, and hides internal notes', async () => {
    expect((await call('/api/public/tickets/DSK-1001?email=wrong@example.com', {}, null)).status).toBe(404)

    const res = await call('/api/public/tickets/DSK-1001?email=ops@harbourlogistics.example', {}, null)
    expect(res.status).toBe(200)
    expect(res.body.ticket.reference).toBe('DSK-1001')
    const internal = res.body.messages.filter((m: { body: string }) => m.body.includes('Reproduced:'))
    expect(internal).toHaveLength(0)
    expect(res.body.messages).toHaveLength(2)
  })

  it('reopens a pending ticket when the customer answers', async () => {
    const res = await call(
      '/api/public/tickets/DSK-1003/reply',
      { method: 'POST', body: JSON.stringify({ email: 'hello@karoocoffee.example', body: 'Here is the statement line you asked for.' }) },
      null,
    )
    expect(res.status).toBe(201)
    expect(res.body.status).toBe('open')
    const detail = await call('/api/tickets/3', {}, agent)
    expect(detail.body.ticket.status).toBe('open')
    expect(detail.body.ticket.resolvedAt).toBeNull()
  })

  it('refuses a reply to a closed ticket', async () => {
    const res = await call(
      '/api/public/tickets/DSK-1006/reply',
      { method: 'POST', body: JSON.stringify({ email: 'ops@harbourlogistics.example', body: 'One more thing please.' }) },
      null,
    )
    expect(res.status).toBe(409)
  })
})

describe('ticket rules', () => {
  it('refuses a status jump that skips the first response', async () => {
    const res = await call('/api/tickets/2', { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) })
    expect(res.status).toBe(422)
    expect(res.body.message).toContain('cannot move straight to resolved')
  })

  it('stamps resolved_at and closes the clock', async () => {
    const res = await call('/api/tickets/5', { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) })
    expect(res.status).toBe(200)
    expect(res.body.ticket.status).toBe('resolved')
    expect(res.body.ticket.resolvedAt).not.toBeNull()
    expect(res.body.ticket.resolutionBreached).toBe(false)
  })

  it('counts only a customer-visible reply as the first response', async () => {
    const note = await call(
      '/api/tickets/7/messages',
      { method: 'POST', body: JSON.stringify({ body: 'Looking into this now.', internal: true }) },
    )
    expect(note.status).toBe(201)
    let detail = await call('/api/tickets/7', {}, agent)
    expect(detail.body.ticket.firstResponseAt).toBeNull()
    expect(detail.body.ticket.status).toBe('new')

    const reply = await call('/api/tickets/7/messages', {
      method: 'POST',
      body: JSON.stringify({ body: 'Thanks Lindiwe — the upload limit was 400 rows, it is now 5,000.' }),
    })
    expect(reply.status).toBe(201)
    detail = await call('/api/tickets/7', {}, agent)
    expect(detail.body.ticket.firstResponseAt).not.toBeNull()
    expect(detail.body.ticket.status).toBe('open')
  })

  it('recomputes the clocks when the priority changes', async () => {
    const before = await call('/api/tickets/1', {}, admin)
    const res = await call('/api/tickets/1', { method: 'PATCH', body: JSON.stringify({ priority: 'urgent' }) })
    expect(res.status).toBe(200)
    expect(res.body.ticket.priority).toBe('urgent')
    expect(res.body.ticket.dueFirstResponse < before.body.ticket.dueFirstResponse).toBe(true)
  })

  it('lets an agent claim a ticket but not assign one to someone else', async () => {
    const self = await call('/api/tickets/2', { method: 'PATCH', body: JSON.stringify({ assigneeId: 2 }) }, agent)
    expect(self.status).toBe(200)
    expect(self.body.ticket.assigneeId).toBe(2)

    const other = await call('/api/tickets/2', { method: 'PATCH', body: JSON.stringify({ assigneeId: 1 }) }, agent)
    expect(other.status).toBe(403)

    const adminAssign = await call('/api/tickets/2', { method: 'PATCH', body: JSON.stringify({ assigneeId: 3 }) }, admin)
    expect(adminAssign.status).toBe(200)
    expect(adminAssign.body.ticket.assignee).toBe('Lebo Mokoena')
  })

  it('rejects an unknown assignee and an unknown priority', async () => {
    expect((await call('/api/tickets/2', { method: 'PATCH', body: JSON.stringify({ assigneeId: 999 }) })).status).toBe(422)
    expect((await call('/api/tickets/2', { method: 'PATCH', body: JSON.stringify({ priority: 'critical' }) })).status).toBe(422)
  })

  it('refuses a reply on a closed ticket until it is reopened', async () => {
    expect(
      (await call('/api/tickets/6/messages', { method: 'POST', body: JSON.stringify({ body: 'One more thing.' }) })).status,
    ).toBe(409)

    const reopened = await call('/api/tickets/6', { method: 'PATCH', body: JSON.stringify({ status: 'open' }) })
    expect(reopened.status).toBe(200)
    expect(reopened.body.ticket.closedAt).toBeNull()
    expect(reopened.body.ticket.resolvedAt).toBeNull()

    expect(
      (await call('/api/tickets/6/messages', { method: 'POST', body: JSON.stringify({ body: 'Following up.' }) })).status,
    ).toBe(201)
  })

  it('filters the queue and flags what is past a clock', async () => {
    const open = await call('/api/tickets?view=open', {}, agent)
    expect(open.body.tickets.every((t: { status: string }) => ['new', 'open', 'pending'].includes(t.status))).toBe(true)

    const overdue = await call('/api/tickets?view=overdue', {}, agent)
    const references = overdue.body.tickets.map((t: { reference: string }) => t.reference)
    expect(references).toContain('DSK-1007')
    expect(overdue.body.counts.overdue).toBe(references.length)

    const mine = await call('/api/tickets?assignee=me', {}, agent)
    expect(mine.body.tickets.every((t: { assigneeId: number }) => t.assigneeId === 2)).toBe(true)
  })

  it('answers 405 for the wrong method on a known route', async () => {
    const res = await call('/api/tickets', { method: 'DELETE' }, admin)
    expect(res.status).toBe(405)
  })
})

describe('knowledge base, reports and audit', () => {
  it('lets only an Admin publish an article', async () => {
    const body = JSON.stringify({
      title: 'Change the invoice footer',
      category: 'Billing',
      summary: 'Where the footer text is set.',
      body: 'Open Settings, then Invoicing, and edit the footer line. It applies to every invoice issued after you save.',
    })
    expect((await call('/api/kb', { method: 'POST', body }, agent)).status).toBe(403)

    const created = await call('/api/kb', { method: 'POST', body }, admin)
    expect(created.status).toBe(201)
    expect(created.body.slug).toBe('change-the-invoice-footer')

    const publicList = await call('/api/public/kb?search=footer', {}, null)
    expect(publicList.body.articles.map((a: { slug: string }) => a.slug)).toContain('change-the-invoice-footer')

    const unpublished = await call(`/api/kb/${created.body.id}`, { method: 'PATCH', body: JSON.stringify({ published: false }) }, admin)
    expect(unpublished.status).toBe(200)
    expect((await call('/api/public/kb/change-the-invoice-footer', {}, null)).status).toBe(404)
  })

  it('computes reports from the tickets, not from cached numbers', async () => {
    const res = await call('/api/reports', {}, agent)
    expect(res.status).toBe(200)
    expect(res.body.totals.total).toBe(8)
    expect(res.body.totals.open).toBe(6)
    expect(res.body.totals.resolved).toBe(1)
    expect(res.body.byStatus.find((s: { status: string }) => s.status === 'closed').count).toBe(1)
    // DSK-1005 was answered seven hours after it was raised, past its four hour clock.
    expect(res.body.totals.firstResponseMetRate).toBeLessThan(100)
    expect(typeof res.body.totals.resolutionMetRate).toBe('number')
    expect(res.body.byAgent.length).toBe(3)
  })

  it('summarises the queue on the dashboard', async () => {
    const res = await call('/api/dashboard', {}, agent)
    expect(res.status).toBe(200)
    expect(res.body.open).toBe(6)
    expect(res.body.unassigned).toBe(2)
    expect(res.body.breaching.map((t: { reference: string }) => t.reference)).toContain('DSK-1007')
    expect(res.body.byPriority.reduce((sum: number, p: { count: number }) => sum + p.count, 0)).toBe(6)
  })

  it('keeps the audit log to Admins', async () => {
    expect((await call('/api/events', {}, agent)).status).toBe(403)
    const res = await call('/api/events?limit=5', {}, admin)
    expect(res.status).toBe(200)
    expect(res.body.events.length).toBeGreaterThan(0)
    expect(res.body.events[0].action).toBeTruthy()
  })
})
