/// <reference types="@cloudflare/workers-types" />
import {
  addMinutes,
  audit,
  badRequest,
  canMove,
  CATEGORIES,
  currentUser,
  emailOk,
  failure,
  int,
  json,
  minutesBetween,
  notFound,
  nowSql,
  oneOf,
  PRIORITIES,
  requireRole,
  slaFor,
  STATUSES,
  text,
  verifyPassword,
  type Category,
  type Env,
  type Priority,
  type Status,
  type User,
} from './lib'

type Ctx = { request: Request; env: Env; url: URL; params: string[] }

const SESSION_HOURS = 12

const sqlPlus = (hours: number) => {
  const date = new Date(Date.now() + hours * 3600_000)
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

const token = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await request.json()
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The columns every ticket view needs, in the shape the client reads. */
const TICKET_COLUMNS = `
  t.id, t.reference, t.subject, t.description, t.status, t.priority, t.category, t.channel,
  t.requester_name AS requesterName, t.requester_email AS requesterEmail,
  t.assignee_id AS assigneeId, u.full_name AS assignee,
  t.client_id AS clientId, c.name AS client,
  t.first_response_at AS firstResponseAt, t.resolved_at AS resolvedAt, t.closed_at AS closedAt,
  t.due_first_response AS dueFirstResponse, t.due_resolution AS dueResolution,
  t.created_at AS createdAt, t.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM messages m WHERE m.ticket_id = t.id AND m.internal = 0) AS messageCount`

type TicketRow = {
  id: number
  reference: string
  subject: string
  description: string
  status: Status
  priority: Priority
  category: Category
  channel: string
  requesterName: string
  requesterEmail: string
  assigneeId: number | null
  assignee: string | null
  clientId: number | null
  client: string | null
  firstResponseAt: string | null
  resolvedAt: string | null
  closedAt: string | null
  dueFirstResponse: string
  dueResolution: string
  createdAt: string
  updatedAt: string
  messageCount: number
}

/**
 * SLA state is derived on read rather than stored: the due dates are fixed at
 * creation, so whether a clock was met is a comparison, not a flag to maintain.
 */
function decorate(row: TicketRow, now = nowSql()) {
  const answeredInTime = row.firstResponseAt ? row.firstResponseAt <= row.dueFirstResponse : null
  const firstResponseBreached = !row.firstResponseAt && now > row.dueFirstResponse
  const closedOut = Boolean(row.resolvedAt || row.closedAt)
  const resolutionBreached = !closedOut && now > row.dueResolution
  return {
    ...row,
    answeredInTime,
    firstResponseBreached,
    resolutionBreached,
    overdue: firstResponseBreached || resolutionBreached,
  }
}

/* ------------------------------------------------------------------ auth */

async function login({ request, env }: Ctx) {
  const data = await body(request)
  const email = text(data.email, 200).toLowerCase()
  const password = text(data.password, 200)
  if (!email || !password) return badRequest({ email: ['Email and password are required'] })

  const row = await env.DB.prepare('SELECT id, email, full_name, role, password_hash FROM users WHERE lower(email) = ?')
    .bind(email)
    .first<{ id: number; email: string; full_name: string; role: 'Admin' | 'Agent'; password_hash: string }>()

  // Same answer for an unknown email and a wrong password.
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return failure('Those credentials do not match an account.', 401)
  }

  const value = token()
  await env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(value, row.id, sqlPlus(SESSION_HOURS))
    .run()
  await audit(env.DB, row.full_name, 'SignIn', 'User', row.id, null)
  return json({ token: value, user: { id: row.id, email: row.email, full_name: row.full_name, role: row.role } })
}

async function me({ request, env }: Ctx) {
  const user = await currentUser(request, env)
  return user ? json(user) : failure('Sign in to continue.', 401)
}

async function logout({ request, env }: Ctx) {
  const auth = request.headers.get('authorization') ?? ''
  const value = auth.replace(/^Bearer\s+/i, '').trim()
  if (value) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(value).run()
  return json({ ok: true })
}

/* ---------------------------------------------------------------- public */

async function publicKb({ env, url }: Ctx) {
  const search = text(url.searchParams.get('search'), 100)
  const articles = await env.DB.prepare(
    `SELECT id, slug, title, category, summary, updated_at AS updatedAt
       FROM kb_articles
      WHERE published = 1
        AND (? = '' OR title LIKE '%' || ? || '%' OR summary LIKE '%' || ? || '%' OR category LIKE '%' || ? || '%')
      ORDER BY category, title`,
  )
    .bind(search, search, search, search)
    .all()
  const categories = await env.DB.prepare(
    'SELECT DISTINCT category FROM kb_articles WHERE published = 1 ORDER BY category',
  ).all<{ category: string }>()
  return json({ articles: articles.results ?? [], categories: (categories.results ?? []).map((c) => c.category) })
}

async function publicKbArticle({ env, params }: Ctx) {
  const article = await env.DB.prepare(
    `SELECT id, slug, title, category, summary, body, updated_at AS updatedAt
       FROM kb_articles WHERE slug = ? AND published = 1`,
  )
    .bind(params[0])
    .first()
  return article ? json(article) : notFound('Article')
}

async function publicCreateTicket({ request, env }: Ctx) {
  const data = await body(request)
  const subject = text(data.subject, 160)
  const description = text(data.description, 8000)
  const requesterName = text(data.requesterName, 120)
  const requesterEmail = text(data.requesterEmail, 200).toLowerCase()
  const category = oneOf(data.category, CATEGORIES, 'Other')
  // A customer may raise the urgency, but only staff can make something urgent.
  const priority = oneOf<Priority>(data.priority, ['low', 'normal', 'high'], 'normal')

  const errors: Record<string, string[]> = {}
  if (subject.length < 5) errors.subject = ['Give the ticket a short subject']
  if (description.length < 20) errors.description = ['Describe the problem in at least 20 characters']
  if (requesterName.length < 2) errors.requesterName = ['Tell us your name']
  if (!emailOk(requesterEmail)) errors.requesterEmail = ['A valid email address is required']
  if (Object.keys(errors).length) return badRequest(errors)

  const client = await env.DB.prepare('SELECT id FROM clients WHERE lower(contact_email) = ?')
    .bind(requesterEmail)
    .first<{ id: number }>()

  const created = nowSql()
  const policy = await slaFor(env.DB, priority)
  const dueFirstResponse = addMinutes(created, policy.first)
  const dueResolution = addMinutes(created, policy.resolution)

  const result = await env.DB.prepare(
    `INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                          requester_name, requester_email, due_first_response, due_resolution, created_at, updated_at)
     VALUES (?, ?, ?, 'new', ?, ?, 'Portal', ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      `TMP-${token().slice(0, 10)}`,
      subject,
      description,
      priority,
      category,
      client?.id ?? null,
      requesterName,
      requesterEmail,
      dueFirstResponse,
      dueResolution,
      created,
      created,
    )
    .run()

  const id = Number(result.meta?.last_row_id ?? 0)
  const reference = `DSK-${1000 + id}`
  await env.DB.prepare('UPDATE tickets SET reference = ? WHERE id = ?').bind(reference, id).run()
  await env.DB.prepare(
    "INSERT INTO messages (ticket_id, author_kind, author_name, body) VALUES (?, 'customer', ?, ?)",
  )
    .bind(id, requesterName, description)
    .run()
  await audit(env.DB, requesterName, 'TicketCreated', 'Ticket', id, `${reference} · ${subject}`)

  return json({ reference, status: 'new', priority, dueFirstResponse, dueResolution }, 201)
}

async function publicTicket({ env, url, params }: Ctx) {
  const email = text(url.searchParams.get('email'), 200).toLowerCase()
  if (!emailOk(email)) return badRequest({ email: ['Your email address is required to look up a ticket'] })

  const ticket = await env.DB.prepare(
    `SELECT ${TICKET_COLUMNS}
       FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN clients c ON c.id = t.client_id
      WHERE t.reference = ? AND lower(t.requester_email) = ?`,
  )
    .bind(params[0], email)
    .first<TicketRow>()
  if (!ticket) return notFound('Ticket')

  // Internal notes never leave the building.
  const messages = await env.DB.prepare(
    `SELECT id, author_kind AS authorKind, author_name AS author, body, created_at AS createdAt
       FROM messages WHERE ticket_id = ? AND internal = 0 ORDER BY created_at, id`,
  )
    .bind(ticket.id)
    .all()

  const { description, requesterEmail, ...safe } = ticket
  return json({ ticket: decorate(safe as TicketRow), messages: messages.results ?? [] })
}

async function publicReply({ request, env, params }: Ctx) {
  const data = await body(request)
  const email = text(data.email, 200).toLowerCase()
  const message = text(data.body, 8000)
  if (!emailOk(email)) return badRequest({ email: ['Your email address is required'] })
  if (message.length < 2) return badRequest({ body: ['Write a message first'] })

  const ticket = await env.DB.prepare(
    'SELECT id, status, reference, requester_name AS requesterName FROM tickets WHERE reference = ? AND lower(requester_email) = ?',
  )
    .bind(params[0], email)
    .first<{ id: number; status: Status; reference: string; requesterName: string }>()
  if (!ticket) return notFound('Ticket')
  if (ticket.status === 'closed') {
    return failure('This ticket is closed. Open a new one and quote its reference.', 409)
  }

  await env.DB.prepare(
    "INSERT INTO messages (ticket_id, author_kind, author_name, body) VALUES (?, 'customer', ?, ?)",
  )
    .bind(ticket.id, ticket.requesterName, message)
    .run()

  // A customer answering puts the ticket back in the agents' queue.
  if (ticket.status === 'pending' || ticket.status === 'resolved') {
    await env.DB.prepare(
      "UPDATE tickets SET status = 'open', resolved_at = NULL, updated_at = datetime('now') WHERE id = ?",
    )
      .bind(ticket.id)
      .run()
    await audit(env.DB, ticket.requesterName, 'StatusChange', 'Ticket', ticket.id, `${ticket.status} → open (customer replied)`)
  } else {
    await env.DB.prepare("UPDATE tickets SET updated_at = datetime('now') WHERE id = ?").bind(ticket.id).run()
  }

  return json({ ok: true, reference: ticket.reference, status: 'open' }, 201)
}

/* -------------------------------------------------------------- dashboard */

async function dashboard({ env }: Ctx) {
  const scalar = async (sql: string) => {
    const row = await env.DB.prepare(sql).first<{ n: number | null }>()
    return Number(row?.n ?? 0)
  }

  const [open, unassigned, answeredToday, resolvedToday] = await Promise.all([
    scalar("SELECT COUNT(*) AS n FROM tickets WHERE status IN ('new','open','pending')"),
    scalar("SELECT COUNT(*) AS n FROM tickets WHERE assignee_id IS NULL AND status IN ('new','open','pending')"),
    scalar("SELECT COUNT(*) AS n FROM tickets WHERE date(first_response_at) = date('now')"),
    scalar("SELECT COUNT(*) AS n FROM tickets WHERE date(resolved_at) = date('now')"),
  ])

  const byStatus = await env.DB.prepare('SELECT status, COUNT(*) AS count FROM tickets GROUP BY status').all<{
    status: Status
    count: number
  }>()

  const byPriority = await env.DB.prepare(
    "SELECT priority, COUNT(*) AS count FROM tickets WHERE status IN ('new','open','pending') GROUP BY priority",
  ).all<{ priority: Priority; count: number }>()

  const avgFirstResponse = await env.DB.prepare(
    'SELECT AVG((julianday(first_response_at) - julianday(created_at)) * 1440) AS minutes FROM tickets WHERE first_response_at IS NOT NULL',
  ).first<{ minutes: number | null }>()

  const recent = await env.DB.prepare(
    `SELECT ${TICKET_COLUMNS}
       FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN clients c ON c.id = t.client_id
      ORDER BY t.created_at DESC LIMIT 6`,
  ).all<TicketRow>()

  const active = await env.DB.prepare(
    `SELECT ${TICKET_COLUMNS}
       FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN clients c ON c.id = t.client_id
      WHERE t.status IN ('new','open','pending')
      ORDER BY t.due_first_response ASC LIMIT 50`,
  ).all<TicketRow>()

  const now = nowSql()
  const decorated = (active.results ?? []).map((row) => decorate(row, now))
  const breaching = decorated.filter((t) => t.overdue).slice(0, 6)

  const agents = await env.DB.prepare(
    `SELECT u.id, u.full_name AS name, u.role,
            SUM(CASE WHEN t.status IN ('new','open','pending') THEN 1 ELSE 0 END) AS open,
            SUM(CASE WHEN t.status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
            COUNT(t.id) AS total
       FROM users u LEFT JOIN tickets t ON t.assignee_id = u.id
      GROUP BY u.id ORDER BY open DESC, u.full_name`,
  ).all()

  return json({
    open,
    unassigned,
    overdue: decorated.filter((t) => t.overdue).length,
    answeredToday,
    resolvedToday,
    avgFirstResponseMinutes: avgFirstResponse?.minutes ? Math.round(avgFirstResponse.minutes) : null,
    byStatus: STATUSES.map((status) => ({
      status,
      count: Number(byStatus.results?.find((r) => r.status === status)?.count ?? 0),
    })),
    byPriority: PRIORITIES.map((priority) => ({
      priority,
      count: Number(byPriority.results?.find((r) => r.priority === priority)?.count ?? 0),
    })),
    recent: (recent.results ?? []).map((row) => decorate(row, now)),
    breaching,
    agents: agents.results ?? [],
  })
}

/* ---------------------------------------------------------------- tickets */

async function listTickets({ env, url, request }: Ctx) {
  const user = (await currentUser(request, env)) as User
  const status = oneOf(url.searchParams.get('status'), STATUSES, '' as Status)
  const priority = oneOf(url.searchParams.get('priority'), PRIORITIES, '' as Priority)
  const view = text(url.searchParams.get('view'), 20)
  const search = text(url.searchParams.get('search'), 100)
  const assignee = text(url.searchParams.get('assignee'), 20)
  const clientId = int(url.searchParams.get('clientId'), 0)

  const rows = await env.DB.prepare(
    `SELECT ${TICKET_COLUMNS}
       FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN clients c ON c.id = t.client_id
      WHERE (? = '' OR t.status = ?)
        AND (? = '' OR t.priority = ?)
        AND (? = 0 OR t.client_id = ?)
        AND (? = '' OR t.subject LIKE '%' || ? || '%' OR t.reference LIKE '%' || ? || '%'
             OR t.requester_name LIKE '%' || ? || '%' OR t.requester_email LIKE '%' || ? || '%')
        AND (? <> 'mine' OR t.assignee_id = ?)
        AND (? <> 'unassigned' OR t.assignee_id IS NULL)
        AND (? <> 'open' OR t.status IN ('new','open','pending'))
      ORDER BY
        CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
        t.created_at DESC`,
  )
    .bind(
      status,
      status,
      priority,
      priority,
      clientId,
      clientId,
      search,
      search,
      search,
      search,
      search,
      view,
      user.id,
      view,
      view,
    )
    .all<TicketRow>()

  const now = nowSql()
  let tickets = (rows.results ?? []).map((row) => decorate(row, now))
  if (view === 'overdue') tickets = tickets.filter((t) => t.overdue)
  if (assignee === 'me') tickets = tickets.filter((t) => t.assigneeId === user.id)
  if (assignee === 'unassigned') tickets = tickets.filter((t) => t.assigneeId === null)

  return json({
    tickets,
    counts: {
      open: tickets.filter((t) => ['new', 'open', 'pending'].includes(t.status)).length,
      overdue: tickets.filter((t) => t.overdue).length,
    },
  })
}

async function ticketDetail({ env, params }: Ctx) {
  const id = int(params[0], 0)
  const ticket = await env.DB.prepare(
    `SELECT ${TICKET_COLUMNS}
       FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN clients c ON c.id = t.client_id
      WHERE t.id = ?`,
  )
    .bind(id)
    .first<TicketRow>()
  if (!ticket) return notFound('Ticket')

  const messages = await env.DB.prepare(
    `SELECT m.id, m.author_kind AS authorKind, m.author_name AS author, m.body, m.internal,
            m.created_at AS createdAt
       FROM messages m WHERE m.ticket_id = ? ORDER BY m.created_at, m.id`,
  )
    .bind(id)
    .all()

  const client = ticket.clientId
    ? await env.DB.prepare('SELECT id, name, contact_email AS contactEmail, plan FROM clients WHERE id = ?')
        .bind(ticket.clientId)
        .first()
    : null

  return json({
    ticket: decorate(ticket),
    messages: messages.results ?? [],
    client,
    transitions: STATUSES.filter((status) => canMove(ticket.status, status) && status !== ticket.status),
  })
}

async function updateTicket({ request, env, params }: Ctx) {
  const auth = await requireRole(request, env, ['Admin', 'Agent'])
  if (auth instanceof Response) return auth

  const id = int(params[0], 0)
  const ticket = await env.DB.prepare(
    'SELECT id, reference, status, priority, assignee_id AS assigneeId FROM tickets WHERE id = ?',
  )
    .bind(id)
    .first<{ id: number; reference: string; status: Status; priority: Priority; assigneeId: number | null }>()
  if (!ticket) return notFound('Ticket')

  const data = await body(request)
  const changes: string[] = []
  let status = ticket.status
  let priority = ticket.priority
  let assigneeId = ticket.assigneeId

  if (data.status !== undefined) {
    const next = oneOf<Status>(data.status, STATUSES, ticket.status)
    if (!STATUSES.includes(String(data.status) as Status)) return badRequest({ status: ['Unknown ticket status'] })
    if (!canMove(ticket.status, next)) {
      return failure(`A ${ticket.status} ticket cannot move straight to ${next}.`, 422)
    }
    status = next
    if (next !== ticket.status) changes.push(`status ${ticket.status} → ${next}`)
  }

  if (data.priority !== undefined) {
    if (!PRIORITIES.includes(String(data.priority) as Priority)) {
      return badRequest({ priority: ['Unknown priority'] })
    }
    priority = String(data.priority) as Priority
    if (priority !== ticket.priority) changes.push(`priority ${ticket.priority} → ${priority}`)
  }

  if (data.assigneeId !== undefined) {
    if (data.assigneeId === null || data.assigneeId === '') {
      assigneeId = null
      if (ticket.assigneeId !== null) changes.push('unassigned')
    } else {
      const target = int(data.assigneeId, 0)
      const exists = await env.DB.prepare('SELECT id, full_name, role FROM users WHERE id = ?')
        .bind(target)
        .first<{ id: number; full_name: string; role: string }>()
      if (!exists) return badRequest({ assigneeId: ['That agent does not exist'] })
      if (auth.role !== 'Admin' && target !== auth.id) {
        return failure('Only an Admin can assign a ticket to someone else.', 403)
      }
      assigneeId = target
      if (target !== ticket.assigneeId) changes.push(`assigned to ${exists.full_name}`)
    }
  }

  // Moving a ticket to another priority restarts its SLA clocks from creation.
  let dueFirstResponse: string | null = null
  let dueResolution: string | null = null
  if (priority !== ticket.priority) {
    const policy = await slaFor(env.DB, priority)
    const created = await env.DB.prepare('SELECT created_at AS createdAt FROM tickets WHERE id = ?')
      .bind(id)
      .first<{ createdAt: string }>()
    dueFirstResponse = addMinutes(created?.createdAt ?? nowSql(), policy.first)
    dueResolution = addMinutes(created?.createdAt ?? nowSql(), policy.resolution)
  }

  const now = nowSql()
  await env.DB.prepare(
    `UPDATE tickets SET
        status = ?,
        priority = ?,
        assignee_id = ?,
        updated_at = datetime('now'),
        due_first_response = COALESCE(?, due_first_response),
        due_resolution = COALESCE(?, due_resolution),
        resolved_at = CASE
          WHEN ? = 'resolved' AND resolved_at IS NULL THEN ?
          WHEN ? IN ('open','pending') AND ? IN ('resolved','closed') THEN NULL
          ELSE resolved_at END,
        closed_at = CASE
          WHEN ? = 'closed' AND closed_at IS NULL THEN ?
          WHEN ? = 'open' THEN NULL
          ELSE closed_at END
      WHERE id = ?`,
  )
    .bind(
      status,
      priority,
      assigneeId,
      dueFirstResponse,
      dueResolution,
      status,
      now,
      status,
      ticket.status,
      status,
      now,
      status,
      id,
    )
    .run()

  if (changes.length) {
    await audit(env.DB, auth.full_name, 'TicketUpdate', 'Ticket', id, changes.join('; '))
  }
  const updated = await env.DB.prepare(
    `SELECT ${TICKET_COLUMNS}
       FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN clients c ON c.id = t.client_id
      WHERE t.id = ?`,
  )
    .bind(id)
    .first<TicketRow>()
  return json({ ticket: updated ? decorate(updated) : null })
}

async function addMessage({ request, env, params }: Ctx) {
  const auth = await requireRole(request, env, ['Admin', 'Agent'])
  if (auth instanceof Response) return auth

  const id = int(params[0], 0)
  const ticket = await env.DB.prepare(
    'SELECT id, status, reference, first_response_at AS firstResponseAt FROM tickets WHERE id = ?',
  )
    .bind(id)
    .first<{ id: number; status: Status; reference: string; firstResponseAt: string | null }>()
  if (!ticket) return notFound('Ticket')

  const data = await body(request)
  const message = text(data.body, 8000)
  const internal = data.internal === true || data.internal === 1
  if (message.length < 2) return badRequest({ body: ['Write a message first'] })
  if (ticket.status === 'closed') return failure('Reopen the ticket before replying.', 409)

  await env.DB.prepare(
    'INSERT INTO messages (ticket_id, author_kind, author_id, author_name, body, internal) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(id, 'agent', auth.id, auth.full_name, message, internal ? 1 : 0)
    .run()

  const now = nowSql()
  // Only a customer-visible reply counts as the first response; an internal
  // note is not an answer to the customer.
  if (!internal) {
    if (!ticket.firstResponseAt) {
      await env.DB.prepare('UPDATE tickets SET first_response_at = ?, updated_at = ? WHERE id = ?')
        .bind(now, now, id)
        .run()
    } else {
      await env.DB.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').bind(now, id).run()
    }
    if (ticket.status === 'new') {
      await env.DB.prepare("UPDATE tickets SET status = 'open' WHERE id = ?").bind(id).run()
      await audit(env.DB, auth.full_name, 'StatusChange', 'Ticket', id, 'new → open (first reply)')
    }
  } else {
    await env.DB.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').bind(now, id).run()
  }
  await audit(env.DB, auth.full_name, internal ? 'InternalNote' : 'Reply', 'Ticket', id, null)

  return json({ ok: true, firstResponseAt: ticket.firstResponseAt ?? (internal ? null : now) }, 201)
}

/* ------------------------------------------------------------- knowledge */

async function listKb({ env }: Ctx) {
  const rows = await env.DB.prepare(
    `SELECT id, slug, title, category, summary, published, updated_at AS updatedAt
       FROM kb_articles ORDER BY published DESC, category, title`,
  ).all()
  return json({ articles: rows.results ?? [] })
}

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)

async function createArticle({ request, env }: Ctx) {
  const auth = await requireRole(request, env, ['Admin'])
  if (auth instanceof Response) return auth

  const data = await body(request)
  const title = text(data.title, 160)
  const category = text(data.category, 60)
  const summary = text(data.summary, 300)
  const articleBody = text(data.body, 20000)
  const errors: Record<string, string[]> = {}
  if (title.length < 4) errors.title = ['A title is required']
  if (category.length < 2) errors.category = ['Pick a category']
  if (articleBody.length < 20) errors.body = ['Write at least a short article']
  if (Object.keys(errors).length) return badRequest(errors)

  let slug = slugify(text(data.slug, 60) || title)
  const clash = await env.DB.prepare('SELECT id FROM kb_articles WHERE slug = ?').bind(slug).first()
  if (clash) slug = `${slug}-${token().slice(0, 4)}`

  const created = await env.DB.prepare(
    'INSERT INTO kb_articles (slug, title, category, summary, body, published) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(slug, title, category, summary, articleBody, data.published === false ? 0 : 1)
    .run()
  await audit(env.DB, auth.full_name, 'KbPublish', 'Article', created.meta?.last_row_id ?? null, title)
  return json({ id: created.meta?.last_row_id ?? null, slug }, 201)
}

async function updateArticle({ request, env, params }: Ctx) {
  const auth = await requireRole(request, env, ['Admin'])
  if (auth instanceof Response) return auth

  const id = int(params[0], 0)
  const existing = await env.DB.prepare('SELECT * FROM kb_articles WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!existing) return notFound('Article')

  const data = await body(request)
  const title = data.title === undefined ? String(existing.title) : text(data.title, 160)
  const category = data.category === undefined ? String(existing.category) : text(data.category, 60)
  const summary = data.summary === undefined ? String(existing.summary) : text(data.summary, 300)
  const articleBody = data.body === undefined ? String(existing.body) : text(data.body, 20000)
  const published = data.published === undefined ? Number(existing.published) : data.published ? 1 : 0

  const errors: Record<string, string[]> = {}
  if (title.length < 4) errors.title = ['A title is required']
  if (articleBody.length < 20) errors.body = ['Write at least a short article']
  if (Object.keys(errors).length) return badRequest(errors)

  await env.DB.prepare(
    "UPDATE kb_articles SET title = ?, category = ?, summary = ?, body = ?, published = ?, updated_at = datetime('now') WHERE id = ?",
  )
    .bind(title, category, summary, articleBody, published, id)
    .run()
  await audit(env.DB, auth.full_name, 'KbUpdate', 'Article', id, title)
  return json({ id, published })
}

/* ---------------------------------------------------------- reports, meta */

async function reports({ env }: Ctx) {
  const totals = await env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status IN ('new','open','pending') THEN 1 ELSE 0 END) AS open,
            SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
            SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) AS closed,
            SUM(CASE WHEN first_response_at IS NOT NULL THEN 1 ELSE 0 END) AS answered,
            SUM(CASE WHEN first_response_at IS NOT NULL AND first_response_at <= due_first_response THEN 1 ELSE 0 END) AS firstMet,
            SUM(CASE WHEN resolved_at IS NOT NULL AND resolved_at <= due_resolution THEN 1 ELSE 0 END) AS resolutionMet,
            AVG(CASE WHEN first_response_at IS NOT NULL THEN (julianday(first_response_at) - julianday(created_at)) * 1440 END) AS avgFirst
       FROM tickets`,
  ).first<Record<string, number | null>>()

  const byStatus = await env.DB.prepare('SELECT status, COUNT(*) AS count FROM tickets GROUP BY status').all<{
    status: Status
    count: number
  }>()
  const byPriority = await env.DB.prepare(
    `SELECT priority, COUNT(*) AS count,
            SUM(CASE WHEN first_response_at IS NOT NULL AND first_response_at <= due_first_response THEN 1 ELSE 0 END) AS met
       FROM tickets GROUP BY priority`,
  ).all<{ priority: Priority; count: number; met: number }>()
  const byCategory = await env.DB.prepare(
    'SELECT category, COUNT(*) AS count FROM tickets GROUP BY category ORDER BY count DESC',
  ).all()
  const byChannel = await env.DB.prepare(
    'SELECT channel, COUNT(*) AS count FROM tickets GROUP BY channel ORDER BY count DESC',
  ).all()
  const byAgent = await env.DB.prepare(
    `SELECT u.id, u.full_name AS name, u.role,
            COUNT(t.id) AS assigned,
            SUM(CASE WHEN t.status IN ('new','open','pending') THEN 1 ELSE 0 END) AS open,
            SUM(CASE WHEN t.status IN ('resolved','closed') THEN 1 ELSE 0 END) AS completed,
            AVG(CASE WHEN t.first_response_at IS NOT NULL THEN (julianday(t.first_response_at) - julianday(t.created_at)) * 1440 END) AS avgFirst
       FROM users u LEFT JOIN tickets t ON t.assignee_id = u.id
      GROUP BY u.id ORDER BY assigned DESC`,
  ).all()

  const total = Number(totals?.total ?? 0)
  const answered = Number(totals?.answered ?? 0)
  const firstMet = Number(totals?.firstMet ?? 0)
  const resolutionMet = Number(totals?.resolutionMet ?? 0)
  const resolvedOrClosed = Number(totals?.resolved ?? 0) + Number(totals?.closed ?? 0)

  return json({
    totals: {
      total,
      open: Number(totals?.open ?? 0),
      resolved: Number(totals?.resolved ?? 0),
      closed: Number(totals?.closed ?? 0),
      answered,
      firstResponseMetRate: answered ? Math.round((firstMet / answered) * 1000) / 10 : 0,
      resolutionMetRate: resolvedOrClosed ? Math.round((resolutionMet / resolvedOrClosed) * 1000) / 10 : 0,
      avgFirstResponseMinutes: totals?.avgFirst ? Math.round(Number(totals.avgFirst)) : null,
    },
    byStatus: STATUSES.map((status) => ({
      status,
      count: Number(byStatus.results?.find((r) => r.status === status)?.count ?? 0),
    })),
    byPriority: PRIORITIES.map((priority) => ({
      priority,
      count: Number(byPriority.results?.find((r) => r.priority === priority)?.count ?? 0),
      met: Number(byPriority.results?.find((r) => r.priority === priority)?.met ?? 0),
    })),
    byCategory: byCategory.results ?? [],
    byChannel: byChannel.results ?? [],
    byAgent: (byAgent.results ?? []).map((a) => {
      const row = a as { avgFirst: number | null }
      return { ...a, avgFirst: row.avgFirst ? Math.round(Number(row.avgFirst)) : null }
    }),
  })
}

async function meta({ env }: Ctx) {
  const [clients, agents, policies] = await Promise.all([
    env.DB.prepare('SELECT id, name, contact_email AS contactEmail, plan FROM clients ORDER BY name').all(),
    env.DB.prepare('SELECT id, full_name AS name, email, role FROM users ORDER BY full_name').all(),
    env.DB.prepare(
      'SELECT priority, first_response_minutes AS first, resolution_minutes AS resolution FROM sla_policies ORDER BY first',
    ).all(),
  ])
  return json({ clients: clients.results ?? [], agents: agents.results ?? [], policies: policies.results ?? [] })
}

async function events(ctx: Ctx) {
  const auth = await requireRole(ctx.request, ctx.env, ['Admin'])
  if (auth instanceof Response) return auth
  const limit = Math.min(Math.max(int(ctx.url.searchParams.get('limit'), 50), 1), 200)
  const rows = await ctx.env.DB.prepare(
    'SELECT id, actor, action, entity, entity_id AS entityId, detail, created_at AS createdAt FROM events ORDER BY id DESC LIMIT ?',
  )
    .bind(limit)
    .all()
  return json({ events: rows.results ?? [] })
}

/* ----------------------------------------------------------------- router */

const routes: Array<[string, RegExp, (ctx: Ctx) => Promise<Response>]> = [
  ['POST', /^\/api\/auth\/login$/, login],
  ['POST', /^\/api\/auth\/logout$/, logout],
  ['GET', /^\/api\/auth\/me$/, me],

  ['GET', /^\/api\/public\/kb$/, publicKb],
  ['GET', /^\/api\/public\/kb\/([a-z0-9-]+)$/, publicKbArticle],
  ['POST', /^\/api\/public\/tickets$/, publicCreateTicket],
  ['GET', /^\/api\/public\/tickets\/([A-Za-z0-9-]+)$/, publicTicket],
  ['POST', /^\/api\/public\/tickets\/([A-Za-z0-9-]+)\/reply$/, publicReply],

  ['GET', /^\/api\/dashboard$/, dashboard],
  ['GET', /^\/api\/tickets$/, listTickets],
  ['GET', /^\/api\/tickets\/(\d+)$/, ticketDetail],
  ['PATCH', /^\/api\/tickets\/(\d+)$/, updateTicket],
  ['POST', /^\/api\/tickets\/(\d+)\/messages$/, addMessage],

  ['GET', /^\/api\/kb$/, listKb],
  ['POST', /^\/api\/kb$/, createArticle],
  ['PATCH', /^\/api\/kb\/(\d+)$/, updateArticle],

  ['GET', /^\/api\/reports$/, reports],
  ['GET', /^\/api\/meta$/, meta],
  ['GET', /^\/api\/events$/, events],
  ['GET', /^\/api\/health$/, async () => json({ ok: true, service: 'mlambo-desk' })],
]

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)

    // The help centre and ticket intake are public; everything else needs a session.
    const open = [/^\/api\/health$/, /^\/api\/auth\//, /^\/api\/public\//]
    if (!open.some((pattern) => pattern.test(url.pathname))) {
      const guard = await currentUser(request, env)
      if (!guard) return failure('Sign in to continue.', 401)
    }

    let pathMatched = false
    for (const [method, pattern, handler] of routes) {
      const match = url.pathname.match(pattern)
      if (!match) continue
      pathMatched = true
      if (request.method !== method) continue
      try {
        return await handler({ request, env, url, params: match.slice(1) })
      } catch (error) {
        console.error('unhandled', error)
        return failure('Something went wrong on our side.', 500)
      }
    }

    return pathMatched ? failure('Method not allowed', 405) : notFound('Route')
  },
}
