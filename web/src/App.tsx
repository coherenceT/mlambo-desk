import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, ApiError, day, relative, session, when } from './api'

/* ------------------------------------------------------------------ types */

type Status = 'new' | 'open' | 'pending' | 'resolved' | 'closed'
type Priority = 'low' | 'normal' | 'high' | 'urgent'

type Ticket = {
  id: number
  reference: string
  subject: string
  description: string
  status: Status
  priority: Priority
  category: string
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
  answeredInTime: boolean | null
  firstResponseBreached: boolean
  resolutionBreached: boolean
  overdue: boolean
}

type Message = {
  id: number
  authorKind: 'customer' | 'agent' | 'system'
  author: string
  body: string
  internal?: number
  createdAt: string
}

type User = { id: number; email: string; full_name: string; role: 'Admin' | 'Agent' }
type Agent = { id: number; name: string; email: string; role: string }
type Client = { id: number; name: string; contactEmail: string; plan: string }
type Policy = { priority: Priority; first: number; resolution: number }

type Meta = { clients: Client[]; agents: Agent[]; policies: Policy[] }

type Dashboard = {
  open: number
  unassigned: number
  overdue: number
  answeredToday: number
  resolvedToday: number
  avgFirstResponseMinutes: number | null
  byStatus: Array<{ status: Status; count: number }>
  byPriority: Array<{ priority: Priority; count: number }>
  recent: Ticket[]
  breaching: Ticket[]
  agents: Array<{ id: number; name: string; role: string; open: number; resolved: number; total: number }>
}

type Reports = {
  totals: {
    total: number
    open: number
    resolved: number
    closed: number
    answered: number
    firstResponseMetRate: number
    resolutionMetRate: number
    avgFirstResponseMinutes: number | null
  }
  byStatus: Array<{ status: Status; count: number }>
  byPriority: Array<{ priority: Priority; count: number; met: number }>
  byCategory: Array<{ category: string; count: number }>
  byChannel: Array<{ channel: string; count: number }>
  byAgent: Array<{
    id: number
    name: string
    role: string
    assigned: number
    open: number
    completed: number
    avgFirst: number | null
  }>
}

type Article = { id: number; slug: string; title: string; category: string; summary: string; body?: string; published?: number; updatedAt: string }

type Detail = {
  ticket: Ticket
  messages: Message[]
  client: { id: number; name: string; contactEmail: string; plan: string } | null
  transitions: Status[]
}

/* ------------------------------------------------------------------ utils */

const useHash = () => {
  const [hash, setHash] = useState(() => window.location.hash.replace(/^#/, '') || '/')
  useEffect(() => {
    const onChange = () => setHash(window.location.hash.replace(/^#/, '') || '/')
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return hash
}

const go = (path: string) => {
  window.location.hash = path
}

const STATUS_LABEL: Record<Status, string> = {
  new: 'New',
  open: 'Open',
  pending: 'Waiting on customer',
  resolved: 'Resolved',
  closed: 'Closed',
}

const initials = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()

const StatusPill = ({ status }: { status: Status }) => <span className={`pill ${status}`}>{STATUS_LABEL[status]}</span>

const PriorityPill = ({ priority }: { priority: Priority }) => <span className={`chip ${priority}`}>{priority}</span>

const SlaChip = ({ ticket }: { ticket: Ticket }) => {
  if (ticket.resolvedAt || ticket.closedAt) {
    return <span className={`sla ${ticket.answeredInTime === false ? 'late' : 'ok'}`}>Closed out</span>
  }
  if (ticket.overdue) {
    const which = ticket.firstResponseBreached ? 'First response' : 'Resolution'
    return <span className="sla late">{which} {relative(ticket.firstResponseBreached ? ticket.dueFirstResponse : ticket.dueResolution)}</span>
  }
  return <span className="sla ok">Due {relative(ticket.firstResponseAt ? ticket.dueResolution : ticket.dueFirstResponse)}</span>
}

/* ----------------------------------------------------------------- public */

function PublicHeader() {
  return (
    <header className="public-head">
      <a className="brand" href="#/">
        <span className="brand-mark">M</span>
        <span>
          <strong>Mlambo Desk</strong>
          <small>Support at Mlambo I.T. Solutions</small>
        </span>
      </a>
      <nav>
        <a href="#/">Help centre</a>
        <a href="#/track">Track a ticket</a>
        <a className="ghost-link" href="#/staff">
          Staff sign in
        </a>
      </nav>
    </header>
  )
}

function HelpCentre() {
  const [data, setData] = useState<{ articles: Article[]; categories: string[] } | null>(null)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      api<{ articles: Article[]; categories: string[] }>(
        `/api/public/kb?search=${encodeURIComponent(search)}&category=${encodeURIComponent(category)}`,
      )
        .then((res) => alive && setData(res))
        .catch((e: ApiError) => alive && setError(e.message))
    }, 160)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [search, category])

  const filtered = (data?.articles ?? []).filter((a) => !category || a.category === category)

  return (
    <>
      <PublicHeader />
      <main className="public-main">
        <section className="hero">
          <p className="eyebrow">Help centre</p>
          <h1>Answers first. A real person when you need one.</h1>
          <p className="lede">
            Search the guides below, or open a ticket — every ticket gets a reference and a
            response clock that you can watch. No password needed to track one.
          </p>
          <div className="hero-actions">
            <a className="btn primary" href="#/new">
              Open a ticket
            </a>
            <a className="btn ghost" href="#/track">
              Track a ticket
            </a>
          </div>
        </section>

        <div className="toolbar">
          <label className="search">
            <span aria-hidden="true">⌕</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search the help centre"
              aria-label="Search articles"
            />
          </label>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
            <option value="">Every category</option>
            {(data?.categories ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {error && <p className="alert">{error}</p>}
        {!data && !error && <p className="muted">Loading the help centre…</p>}

        {data && filtered.length === 0 && (
          <div className="empty">
            <strong>Nothing matches that search</strong>
            <span>Try fewer words, or open a ticket and we will answer directly.</span>
          </div>
        )}

        <ul className="article-grid">
          {filtered.map((article) => (
            <li key={article.slug}>
              <a href={`#/kb/${article.slug}`} className="article-card">
                <span className="chip soft">{article.category}</span>
                <h2>{article.title}</h2>
                <p className="muted small">{article.summary}</p>
                <span className="muted small">Updated {day(article.updatedAt)}</span>
              </a>
            </li>
          ))}
        </ul>
      </main>
      <footer className="public-foot">
        Mlambo I.T. Solutions · Pietermaritzburg, South Africa · Demo help centre, fictional clients.
      </footer>
    </>
  )
}

function ArticlePage({ slug }: { slug: string }) {
  const [article, setArticle] = useState<Article | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Article>(`/api/public/kb/${slug}`)
      .then(setArticle)
      .catch((e: ApiError) => setError(e.message))
  }, [slug])

  return (
    <>
      <PublicHeader />
      <main className="public-main">
        <a className="back" href="#/">
          ← Help centre
        </a>
        {error && (
          <div className="empty">
            <strong>{error}</strong>
            <a href="#/">Back to the help centre</a>
          </div>
        )}
        {!error && !article && <p className="muted">Loading article…</p>}
        {article && (
          <article className="article">
            <span className="chip soft">{article.category}</span>
            <h1>{article.title}</h1>
            <p className="muted small">Updated {day(article.updatedAt)}</p>
            {article.body?.split('\n\n').map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
            <div className="article-foot">
              <span className="muted small">Still stuck? A ticket gets a reference and a clock.</span>
              <a className="btn primary small" href="#/new">
                Open a ticket
              </a>
            </div>
          </article>
        )}
      </main>
    </>
  )
}

function NewTicket() {
  const [form, setForm] = useState({
    requesterName: '',
    requesterEmail: '',
    subject: '',
    description: '',
    category: 'Other',
    priority: 'normal',
  })
  const [errors, setErrors] = useState<Record<string, string[]>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{ reference: string; dueFirstResponse: string } | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setErrors({})
    setMessage('')
    try {
      const res = await api<{ reference: string; dueFirstResponse: string }>('/api/public/tickets', {
        method: 'POST',
        body: form,
      })
      setCreated(res)
    } catch (e) {
      const err = e as ApiError
      setErrors(err.errors)
      setMessage(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PublicHeader />
      <main className="public-main narrow">
        <a className="back" href="#/">
          ← Help centre
        </a>
        {created ? (
          <section className="card success">
            <p className="eyebrow">Ticket created</p>
            <h1>{created.reference}</h1>
            <p>
              We have it. The first reply is due by <strong>{when(created.dueFirstResponse)}</strong>. Keep
              the reference — you can track the ticket with it and your email, no password needed.
            </p>
            <div className="hero-actions">
              <button className="btn primary" onClick={() => go(`/track?reference=${created.reference}`)}>
                Track this ticket
              </button>
              <button className="btn ghost" onClick={() => setCreated(null)}>
                Open another
              </button>
            </div>
          </section>
        ) : (
          <section className="card">
            <p className="eyebrow">New ticket</p>
            <h1>Tell us what is happening</h1>
            <p className="muted">
              The more specific you are, the faster we can help. Screenshots can follow by email.
            </p>
            <form className="form stacked" onSubmit={submit}>
              {message && <p className="alert inline">{message}</p>}
              <div className="form-row">
                <label>
                  Your name
                  <input
                    value={form.requesterName}
                    onChange={(e) => setForm({ ...form, requesterName: e.target.value })}
                    required
                  />
                  {errors.requesterName && <span className="field-error">{errors.requesterName[0]}</span>}
                </label>
                <label>
                  Email
                  <input
                    type="email"
                    value={form.requesterEmail}
                    onChange={(e) => setForm({ ...form, requesterEmail: e.target.value })}
                    required
                  />
                  {errors.requesterEmail && <span className="field-error">{errors.requesterEmail[0]}</span>}
                </label>
              </div>
              <label>
                Subject
                <input
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  placeholder="One line: what is broken?"
                  required
                />
                {errors.subject && <span className="field-error">{errors.subject[0]}</span>}
              </label>
              <div className="form-row">
                <label>
                  Category
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {['Bug', 'Question', 'Billing', 'Access', 'Other'].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Urgency
                  <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                    <option value="low">Low — a question or a nice-to-have</option>
                    <option value="normal">Normal — work is affected</option>
                    <option value="high">High — work is blocked</option>
                  </select>
                </label>
              </div>
              <label>
                What is happening?
                <textarea
                  rows={6}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="What did you do, what did you expect, and what happened instead?"
                  required
                />
                {errors.description && <span className="field-error">{errors.description[0]}</span>}
              </label>
              <div className="modal-actions">
                <a className="btn ghost" href="#/">
                  Cancel
                </a>
                <button className="btn primary" disabled={busy}>
                  {busy ? 'Sending…' : 'Open ticket'}
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </>
  )
}

function TrackTicket() {
  const initial = useMemo(() => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('reference') ?? '', [])
  const [reference, setReference] = useState(initial)
  const [email, setEmail] = useState('')
  const [data, setData] = useState<{ ticket: Ticket; messages: Message[] } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState('')
  const [replyNote, setReplyNote] = useState('')

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setData(null)
    try {
      const res = await api<{ ticket: Ticket; messages: Message[] }>(
        `/api/public/tickets/${encodeURIComponent(reference.trim())}?email=${encodeURIComponent(email.trim())}`,
      )
      setData(res)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  const sendReply = async (event: React.FormEvent) => {
    event.preventDefault()
    if (reply.trim().length < 2) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/public/tickets/${encodeURIComponent(reference.trim())}/reply`, {
        method: 'POST',
        body: { email: email.trim(), body: reply },
      })
      setReply('')
      setReplyNote('Reply sent. The ticket is back with the team.')
      const res = await api<{ ticket: Ticket; messages: Message[] }>(
        `/api/public/tickets/${encodeURIComponent(reference.trim())}?email=${encodeURIComponent(email.trim())}`,
      )
      setData(res)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PublicHeader />
      <main className="public-main narrow">
        <a className="back" href="#/">
          ← Help centre
        </a>
        <section className="card">
          <p className="eyebrow">Track</p>
          <h1>Where is my ticket?</h1>
          <form className="form stacked" onSubmit={lookup}>
            <div className="form-row">
              <label>
                Reference
                <input
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="DSK-1001"
                  required
                />
              </label>
              <label>
                Email on the ticket
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </label>
            </div>
            <div className="modal-actions">
              <button className="btn primary" disabled={busy}>
                {busy ? 'Looking…' : 'Find ticket'}
              </button>
            </div>
          </form>
          {error && <p className="alert inline">{error}</p>}
        </section>

        {data && (
          <section className="card ticket-public">
            <div className="card-head">
              <div>
                <span className="muted small">{data.ticket.reference}</span>
                <h2>{data.ticket.subject}</h2>
              </div>
              <span className="row">
                <PriorityPill priority={data.ticket.priority} />
                <StatusPill status={data.ticket.status} />
              </span>
            </div>
            <SlaChip ticket={data.ticket} />
            <ul className="thread">
              {data.messages.map((m) => (
                <li key={m.id} className={`bubble ${m.authorKind}`}>
                  <div className="bubble-head">
                    <strong>{m.authorKind === 'agent' ? `${m.author} · Mlambo Desk` : m.author}</strong>
                    <span className="muted small">{when(m.createdAt)}</span>
                  </div>
                  <p>{m.body}</p>
                </li>
              ))}
            </ul>
            {data.ticket.status !== 'closed' ? (
              <form className="form stacked" onSubmit={sendReply}>
                {replyNote && <p className="note-ok">{replyNote}</p>}
                <label>
                  Add to the ticket
                  <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to the team…" />
                </label>
                <div className="modal-actions">
                  <button className="btn primary small" disabled={busy}>
                    Send reply
                  </button>
                </div>
              </form>
            ) : (
              <p className="muted small">This ticket is closed. Open a new one and quote {data.ticket.reference}.</p>
            )}
          </section>
        )}
      </main>
    </>
  )
}

/* ------------------------------------------------------------------ staff */

function Login({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [email, setEmail] = useState('admin@mlambo.example.com')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api<{ token: string; user: User }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      })
      session.token = res.token
      onSignedIn(res.user)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="brand">
          <span className="brand-mark">M</span>
          <span>
            <strong>Mlambo Desk</strong>
            <small>Agent workspace</small>
          </span>
        </div>
        <h1>Agent sign in</h1>
        <p className="muted">The queue, the clocks and the help centre live behind this door.</p>
        <form onSubmit={submit}>
          {error && <p className="alert">{error}</p>}
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label>
            Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <button className="btn primary block" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="hint">
          <strong>Demo accounts</strong>
          admin@mlambo.example.com · Desk2026!<br />
          sipho@mlambo.example.com · same password
        </p>
        <a className="back" href="#/">
          ← Back to the help centre
        </a>
      </div>
    </div>
  )
}

const NAV = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'tickets', label: 'Tickets' },
  { key: 'kb', label: 'Help centre' },
  { key: 'reports', label: 'Reports' },
  { key: 'audit', label: 'Audit log', adminOnly: true },
]

function Shell({ user, route, onSignOut }: { user: User; route: string; onSignOut: () => void }) {
  const active = route.replace(/^\/staff\/?/, '').split('?')[0] || 'dashboard'
  const [meta, setMeta] = useState<Meta | null>(null)

  useEffect(() => {
    api<Meta>('/api/meta')
      .then(setMeta)
      .catch(() => undefined)
  }, [])

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">M</span>
          <span>
            <strong>Mlambo Desk</strong>
            <small>Agent workspace</small>
          </span>
        </div>
        <nav>
          {NAV.filter((item) => !item.adminOnly || user.role === 'Admin').map((item) => (
            <a key={item.key} className={active === item.key ? 'active' : ''} href={`#/staff/${item.key}`}>
              {item.label}
            </a>
          ))}
          <a href="#/">Help centre ↗</a>
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <span className="avatar">{initials(user.full_name)}</span>
            <span>
              <strong>{user.full_name}</strong>
              <small>{user.role}</small>
            </span>
          </div>
          <button className="btn ghost small" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="workspace">
        {active === 'dashboard' && <DashboardView />}
        {active === 'tickets' && <TicketsView user={user} meta={meta} />}
        {active === 'kb' && <KbView user={user} />}
        {active === 'reports' && <ReportsView />}
        {active === 'audit' && <AuditView />}
      </main>
    </div>
  )
}

function DashboardView() {
  const [data, setData] = useState<Dashboard | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Dashboard>('/api/dashboard')
      .then(setData)
      .catch((e: ApiError) => setError(e.message))
  }, [])

  if (error) return <p className="alert">{error}</p>
  if (!data) return <p className="muted">Loading the queue…</p>

  const maxStatus = Math.max(1, ...data.byStatus.map((s) => s.count))

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Overview</p>
          <h1>The queue, right now</h1>
          <p className="muted">Clocks are compared on read, so nothing here can be stale.</p>
        </div>
      </header>

      <div className="kpis">
        <div className="card kpi">
          <span>Open tickets</span>
          <strong>{data.open}</strong>
          <small>{data.unassigned} unassigned</small>
        </div>
        <div className={`card kpi ${data.overdue ? 'danger' : ''}`}>
          <span>Past a clock</span>
          <strong>{data.overdue}</strong>
          <small>first response or resolution</small>
        </div>
        <div className="card kpi accent">
          <span>Answered today</span>
          <strong>{data.answeredToday}</strong>
          <small>{data.resolvedToday} resolved today</small>
        </div>
        <div className="card kpi">
          <span>First response</span>
          <strong>{data.avgFirstResponseMinutes === null ? '—' : `${data.avgFirstResponseMinutes}m`}</strong>
          <small>average, all time</small>
        </div>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h2>By status</h2>
            <span className="muted small">every ticket ever raised</span>
          </div>
          <ul className="bars">
            {data.byStatus.map((s) => (
              <li key={s.status}>
                <span>{STATUS_LABEL[s.status]}</span>
                <div className="bar">
                  <i style={{ width: `${Math.round((s.count / maxStatus) * 100)}%` }} />
                </div>
                <strong>{s.count}</strong>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Open by priority</h2>
          </div>
          <ul className="plain-list">
            {data.byPriority.map((p) => (
              <li key={p.priority}>
                <PriorityPill priority={p.priority} />
                <strong>{p.count}</strong>
              </li>
            ))}
          </ul>

          <h3>Agent load</h3>
          <ul className="plain-list">
            {data.agents.map((a) => (
              <li key={a.id}>
                <div>
                  <strong>{a.name}</strong>
                  <span className="muted small">{a.role}</span>
                </div>
                <span className="muted small">
                  {a.open} open · {a.resolved} resolved
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card flush">
        <div className="card-head padded">
          <h2>Closest to breaching</h2>
          <a className="small" href="#/staff/tickets?view=overdue">
            All overdue →
          </a>
        </div>
        {data.breaching.length === 0 ? (
          <p className="muted small padded-text">No open ticket is past its clock.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Priority</th>
                  <th>Assignee</th>
                  <th>Clock</th>
                </tr>
              </thead>
              <tbody>
                {data.breaching.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.subject}</strong>
                      <div className="muted small">
                        {t.reference} · {t.client ?? t.requesterName}
                      </div>
                    </td>
                    <td>
                      <PriorityPill priority={t.priority} />
                    </td>
                    <td>{t.assignee ?? <span className="muted">Unassigned</span>}</td>
                    <td>
                      <SlaChip ticket={t} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card flush" style={{ marginTop: 16 }}>
        <div className="card-head padded">
          <h2>Latest tickets</h2>
          <a className="small" href="#/staff/tickets">
            Open the queue →
          </a>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Requester</th>
                <th>Status</th>
                <th className="num">Raised</th>
              </tr>
            </thead>
            <tbody>
              {data.recent.map((t) => (
                <tr key={t.id}>
                  <td>
                    <strong>{t.subject}</strong>
                    <div className="muted small">{t.reference}</div>
                  </td>
                  <td>
                    {t.requesterName}
                    <div className="muted small">{t.client ?? '—'}</div>
                  </td>
                  <td>
                    <StatusPill status={t.status} />
                  </td>
                  <td className="num muted small">{when(t.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function TicketsView({ user, meta }: { user: User; meta: Meta | null }) {
  const [tickets, setTickets] = useState<Ticket[] | null>(null)
  const [status, setStatus] = useState('')
  const [priority, setPriority] = useState('')
  const [view, setView] = useState('open')
  const [search, setSearch] = useState('')
  const [clientId, setClientId] = useState('')
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    api<{ tickets: Ticket[] }>(
      `/api/tickets?status=${encodeURIComponent(status)}&priority=${encodeURIComponent(priority)}` +
        `&view=${encodeURIComponent(view)}&search=${encodeURIComponent(search)}&clientId=${encodeURIComponent(clientId)}`,
    )
      .then((res) => setTickets(res.tickets))
      .catch((e: ApiError) => setError(e.message))
  }, [status, priority, view, search, clientId])

  useEffect(() => {
    const timer = setTimeout(load, 160)
    return () => clearTimeout(timer)
  }, [load])

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Tickets</p>
          <h1>The queue</h1>
          <p className="muted">Priority first, then oldest. Every reply answers the customer; notes stay internal.</p>
        </div>
      </header>

      <div className="toolbar">
        <label className="search">
          <span aria-hidden="true">⌕</span>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search reference, subject or requester" />
        </label>
        <select value={view} onChange={(e) => setView(e.target.value)} aria-label="Queue view">
          <option value="open">Open queue</option>
          <option value="overdue">Past a clock</option>
          <option value="mine">Assigned to me</option>
          <option value="all">Every ticket</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">Every status</option>
          {(['new', 'open', 'pending', 'resolved', 'closed'] as Status[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority">
          <option value="">Every priority</option>
          {(['urgent', 'high', 'normal', 'low'] as Priority[]).map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <select value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="Filter by client">
          <option value="">Every client</option>
          {(meta?.clients ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="alert">{error}</p>}
      {!tickets && !error && <p className="muted">Loading tickets…</p>}

      {tickets && tickets.length === 0 && (
        <div className="empty">
          <strong>Nothing in this view</strong>
          <span>Try another filter — or enjoy the quiet.</span>
        </div>
      )}

      {tickets && tickets.length > 0 && (
        <section className="card flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Client</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Assignee</th>
                  <th>SLA</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr key={t.id} className="clickable" onClick={() => setOpenId(t.id)}>
                    <td>
                      <strong>{t.subject}</strong>
                      <div className="muted small">
                        {t.reference} · {t.category} · {t.messageCount} messages
                      </div>
                    </td>
                    <td>
                      {t.client ?? <span className="muted">—</span>}
                      <div className="muted small">{t.requesterName}</div>
                    </td>
                    <td>
                      <PriorityPill priority={t.priority} />
                    </td>
                    <td>
                      <StatusPill status={t.status} />
                    </td>
                    <td>{t.assignee ?? <span className="muted small">Unassigned</span>}</td>
                    <td>
                      <SlaChip ticket={t} />
                    </td>
                    <td className="num">
                      <button className="btn tiny">Open</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {openId !== null && (
        <TicketDrawer
          id={openId}
          user={user}
          meta={meta}
          onClose={() => {
            setOpenId(null)
            load()
          }}
        />
      )}
    </>
  )
}

function TicketDrawer({ id, user, meta, onClose }: { id: number; user: User; meta: Meta | null; onClose: () => void }) {
  const [data, setData] = useState<Detail | null>(null)
  const [message, setMessage] = useState('')
  const [internal, setInternal] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api<Detail>(`/api/tickets/${id}`)
      .then(setData)
      .catch((e: ApiError) => setError(e.message))
  }, [id])

  useEffect(load, [load])

  const patch = async (payload: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      await api(`/api/tickets/${id}`, { method: 'PATCH', body: payload })
      load()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  const send = async (event: React.FormEvent) => {
    event.preventDefault()
    if (message.trim().length < 2) return
    setBusy(true)
    setError('')
    try {
      await api(`/api/tickets/${id}/messages`, { method: 'POST', body: { body: message, internal } })
      setMessage('')
      load()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Ticket detail">
      <div className="modal wide">
        <div className="modal-head">
          <div>
            {data && <span className="muted small">{data.ticket.reference}</span>}
            <h2>{data ? data.ticket.subject : 'Loading…'}</h2>
          </div>
          <button className="icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {error && <p className="alert">{error}</p>}

        {data && (
          <div className="modal-body">
            <div className="detail-meta">
              <div>
                <span>Status</span>
                <StatusPill status={data.ticket.status} />
              </div>
              <div>
                <span>Priority</span>
                <PriorityPill priority={data.ticket.priority} />
              </div>
              <div>
                <span>Requester</span>
                <strong>{data.ticket.requesterName}</strong>
                <span className="muted small">{data.ticket.requesterEmail}</span>
              </div>
              <div>
                <span>Client</span>
                <strong>{data.client?.name ?? 'No client record'}</strong>
                {data.client && <span className="muted small">{data.client.plan} plan</span>}
              </div>
              <div>
                <span>First response due</span>
                <strong>{when(data.ticket.dueFirstResponse)}</strong>
                <span className="muted small">{data.ticket.firstResponseAt ? `answered ${when(data.ticket.firstResponseAt)}` : 'not answered yet'}</span>
              </div>
              <div>
                <span>Resolution due</span>
                <strong>{when(data.ticket.dueResolution)}</strong>
                <span className="muted small">{data.ticket.resolvedAt ? 'resolved' : 'clock running'}</span>
              </div>
            </div>

            <div className="control-row">
              <label>
                Assignee
                <select
                  value={data.ticket.assigneeId ?? ''}
                  disabled={busy}
                  onChange={(e) => patch({ assigneeId: e.target.value === '' ? null : Number(e.target.value) })}
                >
                  <option value="">Unassigned</option>
                  {(meta?.agents ?? []).map((agent) => (
                    <option key={agent.id} value={agent.id} disabled={user.role !== 'Admin' && agent.id !== user.id}>
                      {agent.name}
                      {agent.id === user.id ? ' (you)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <select value={data.ticket.priority} disabled={busy} onChange={(e) => patch({ priority: e.target.value })}>
                  {(['low', 'normal', 'high', 'urgent'] as Priority[]).map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <div className="stage-actions">
                {data.transitions.length === 0 ? (
                  <span className="muted small">No moves left from {data.ticket.status}.</span>
                ) : (
                  data.transitions.map((next) => (
                    <button
                      key={next}
                      className={`btn small ${next === 'closed' ? 'warn' : ''}`}
                      disabled={busy}
                      onClick={() => patch({ status: next })}
                    >
                      {STATUS_LABEL[next]}
                    </button>
                  ))
                )}
              </div>
            </div>

            <p className="note-body">{data.ticket.description}</p>

            <h3>Conversation</h3>
            <ul className="thread">
              {data.messages.map((m) => (
                <li
                  key={m.id}
                  className={`bubble ${m.authorKind} ${m.internal ? 'internal' : ''}`}
                >
                  <div className="bubble-head">
                    <strong>
                      {m.author}
                      {m.internal ? ' · internal note' : m.authorKind === 'agent' ? ' · agent' : ''}
                    </strong>
                    <span className="muted small">{when(m.createdAt)}</span>
                  </div>
                  <p>{m.body}</p>
                </li>
              ))}
            </ul>

            <form className="note-form" onSubmit={send}>
              <textarea
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={internal ? 'A note only your team can see…' : 'Reply to the customer…'}
              />
              <div className="note-controls">
                <label className="toggle">
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                  Internal note
                </label>
                <button className="btn primary small" disabled={busy}>
                  {internal ? 'Save note' : 'Send reply'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  )
}

function KbView({ user }: { user: User }) {
  const [articles, setArticles] = useState<Article[] | null>(null)
  const [editing, setEditing] = useState<Article | 'new' | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    api<{ articles: Article[] }>('/api/kb')
      .then((res) => setArticles(res.articles))
      .catch((e: ApiError) => setError(e.message))
  }, [])

  useEffect(load, [load])

  const togglePublish = async (article: Article) => {
    try {
      await api(`/api/kb/${article.id}`, { method: 'PATCH', body: { published: !article.published } })
      load()
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Help centre</p>
          <h1>Articles</h1>
          <p className="muted">Published articles show on the public help centre immediately.</p>
        </div>
        {user.role === 'Admin' && (
          <div className="head-actions">
            <button className="btn primary" onClick={() => setEditing('new')}>
              New article
            </button>
          </div>
        )}
      </header>

      {error && <p className="alert">{error}</p>}
      {!articles && !error && <p className="muted">Loading articles…</p>}

      {articles && (
        <section className="card flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Article</th>
                  <th>Category</th>
                  <th>Visibility</th>
                  <th className="num">Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {articles.map((article) => (
                  <tr key={article.id}>
                    <td>
                      <strong>{article.title}</strong>
                      <div className="muted small">/{article.slug}</div>
                    </td>
                    <td>{article.category}</td>
                    <td>
                      <span className={`pill ${article.published ? 'active' : 'draft'}`}>
                        {article.published ? 'published' : 'draft'}
                      </span>
                    </td>
                    <td className="num muted small">{day(article.updatedAt)}</td>
                    <td className="num">
                      {user.role === 'Admin' ? (
                        <span className="row">
                          <button className="btn tiny" onClick={() => setEditing(article)}>
                            Edit
                          </button>
                          <button className="btn tiny ghost" onClick={() => togglePublish(article)}>
                            {article.published ? 'Unpublish' : 'Publish'}
                          </button>
                        </span>
                      ) : (
                        <span className="muted small">Admin only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {editing && (
        <ArticleForm
          article={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
          }}
        />
      )}
    </>
  )
}

function ArticleForm({ article, onClose, onSaved }: { article: Article | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    title: article?.title ?? '',
    category: article?.category ?? 'Support',
    summary: article?.summary ?? '',
    body: article?.body ?? '',
    published: article ? Boolean(article.published) : true,
  })
  const [errors, setErrors] = useState<Record<string, string[]>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setErrors({})
    setMessage('')
    try {
      if (article) await api(`/api/kb/${article.id}`, { method: 'PATCH', body: form })
      else await api('/api/kb', { method: 'POST', body: form })
      onSaved()
    } catch (e) {
      const err = e as ApiError
      setErrors(err.errors)
      setMessage(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={article ? 'Edit article' : 'New article'}>
      <div className="modal">
        <div className="modal-head">
          <h2>{article ? 'Edit article' : 'New article'}</h2>
          <button className="icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <form className="modal-body form" onSubmit={submit}>
          {message && <p className="alert inline">{message}</p>}
          <label>
            Title
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
            {errors.title && <span className="field-error">{errors.title[0]}</span>}
          </label>
          <div className="form-row">
            <label>
              Category
              <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} required />
            </label>
            <label>
              Visibility
              <select
                value={form.published ? 'published' : 'draft'}
                onChange={(e) => setForm({ ...form, published: e.target.value === 'published' })}
              >
                <option value="published">Published</option>
                <option value="draft">Draft</option>
              </select>
            </label>
          </div>
          <label>
            Summary
            <input value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
          </label>
          <label>
            Body
            <textarea rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required />
            {errors.body && <span className="field-error">{errors.body[0]}</span>}
          </label>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save article'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function ReportsView() {
  const [data, setData] = useState<Reports | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Reports>('/api/reports')
      .then(setData)
      .catch((e: ApiError) => setError(e.message))
  }, [])

  if (error) return <p className="alert">{error}</p>
  if (!data) return <p className="muted">Loading reports…</p>

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Reports</p>
          <h1>Support performance</h1>
          <p className="muted">Compliance compares each ticket with the clock it was given at creation.</p>
        </div>
      </header>

      <div className="kpis">
        <div className="card kpi">
          <span>Tickets</span>
          <strong>{data.totals.total}</strong>
          <small>{data.totals.open} open</small>
        </div>
        <div className="card kpi accent">
          <span>First response met</span>
          <strong>{data.totals.firstResponseMetRate}%</strong>
          <small>{data.totals.answered} answered</small>
        </div>
        <div className="card kpi">
          <span>Resolution met</span>
          <strong>{data.totals.resolutionMetRate}%</strong>
          <small>{data.totals.resolved + data.totals.closed} resolved or closed</small>
        </div>
        <div className="card kpi">
          <span>Avg first response</span>
          <strong>{data.totals.avgFirstResponseMinutes === null ? '—' : `${data.totals.avgFirstResponseMinutes}m`}</strong>
          <small>minutes, all time</small>
        </div>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h2>SLA by priority</h2>
          </div>
          <ul className="plain-list">
            {data.byPriority.map((p) => (
              <li key={p.priority}>
                <div>
                  <PriorityPill priority={p.priority} />
                  <span className="muted small">{p.count} tickets</span>
                </div>
                <strong>
                  {p.count ? `${Math.round((p.met / p.count) * 100)}%` : '—'}
                  <span className="muted small"> first response</span>
                </strong>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Categories</h2>
          </div>
          <ul className="plain-list">
            {data.byCategory.map((c) => (
              <li key={c.category}>
                <strong>{c.category}</strong>
                <span className="muted small">{c.count}</span>
              </li>
            ))}
          </ul>
          <h3>Channels</h3>
          <ul className="plain-list">
            {data.byChannel.map((c) => (
              <li key={c.channel}>
                <strong>{c.channel}</strong>
                <span className="muted small">{c.count}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card flush">
        <div className="card-head padded">
          <h2>By agent</h2>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Agent</th>
                <th className="num">Assigned</th>
                <th className="num">Open</th>
                <th className="num">Completed</th>
                <th className="num">Avg first response</th>
              </tr>
            </thead>
            <tbody>
              {data.byAgent.map((a) => (
                <tr key={a.id}>
                  <td>
                    <strong>{a.name}</strong>
                    <div className="muted small">{a.role}</div>
                  </td>
                  <td className="num">{a.assigned}</td>
                  <td className="num">{a.open}</td>
                  <td className="num">{a.completed}</td>
                  <td className="num">{a.avgFirst === null ? '—' : `${a.avgFirst}m`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function AuditView() {
  const [rows, setRows] = useState<Array<{ id: number; actor: string; action: string; entity: string; detail: string | null; createdAt: string }> | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ events: typeof rows }>('/api/events?limit=100')
      .then((res) => setRows(res.events))
      .catch((e: ApiError) => setError(e.message))
  }, [])

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>Audit log</h1>
          <p className="muted">Every sign-in, ticket move, reply and article change, in order.</p>
        </div>
      </header>

      {error && <p className="alert">{error}</p>}
      {!rows && !error && <p className="muted">Loading events…</p>}

      {rows && (
        <section className="card flush">
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="muted small">{when(e.createdAt)}</td>
                    <td>{e.actor}</td>
                    <td>
                      <span className="pill draft">{e.action}</span>
                    </td>
                    <td>{e.entity}</td>
                    <td className="muted small">{e.detail ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}

/* -------------------------------------------------------------------- app */

export default function App() {
  const route = useHash()
  const [user, setUser] = useState<User | null>(null)
  const [checking, setChecking] = useState(Boolean(session.token))

  useEffect(() => {
    if (!session.token) {
      setChecking(false)
      return
    }
    api<User>('/api/auth/me')
      .then(setUser)
      .catch(() => session.clear())
      .finally(() => setChecking(false))
  }, [])

  useEffect(() => {
    const onSignOut = () => {
      setUser(null)
      go('/staff')
    }
    window.addEventListener('desk:signed-out', onSignOut)
    return () => window.removeEventListener('desk:signed-out', onSignOut)
  }, [])

  const articleMatch = useMemo(() => route.match(/^\/kb\/([a-z0-9-]+)$/), [route])

  if (route.startsWith('/staff')) {
    if (checking) return <p className="muted checking">Checking your session…</p>
    if (!user) return <Login onSignedIn={setUser} />
    return (
      <Shell
        user={user}
        route={route}
        onSignOut={() => {
          api('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
          session.clear()
          setUser(null)
          go('/staff')
        }}
      />
    )
  }

  if (articleMatch) return <ArticlePage slug={articleMatch[1]} />
  if (route.startsWith('/new')) return <NewTicket />
  if (route.startsWith('/track')) return <TrackTicket />
  return <HelpCentre />
}
