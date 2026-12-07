-- Fictional seed data. Passwords are PBKDF2-SHA256 hashes of the demo password.
INSERT INTO users (email, full_name, password_hash, role) VALUES
  ('admin@mlambo.example.com', 'Thandi Mlambo',
   'pbkdf2$sha256$100000$531e814b5268520b6b72687812345205$bca6a116fdcfc68f315e57322e69adf69b459eb229ba6553717fa196dcd488b7', 'Admin'),
  ('sipho@mlambo.example.com', 'Sipho Ndlovu',
   'pbkdf2$sha256$100000$531e814b5268520b6b72687812345205$bca6a116fdcfc68f315e57322e69adf69b459eb229ba6553717fa196dcd488b7', 'Agent'),
  ('lebo@mlambo.example.com', 'Lebo Mokoena',
   'pbkdf2$sha256$100000$531e814b5268520b6b72687812345205$bca6a116fdcfc68f315e57322e69adf69b459eb229ba6553717fa196dcd488b7', 'Agent');

INSERT INTO sla_policies (priority, first_response_minutes, resolution_minutes) VALUES
  ('urgent', 15, 120),
  ('high', 60, 480),
  ('normal', 240, 1440),
  ('low', 480, 2880);

INSERT INTO clients (name, contact_email, plan) VALUES
  ('Harbour Logistics', 'ops@harbourlogistics.example', 'Enterprise'),
  ('Karoo Coffee Roasters', 'hello@karoocoffee.example', 'Business'),
  ('Umhlanga Dental Studio', 'reception@umhlangadental.example', 'Business'),
  ('Thuli Attorneys', 'admin@thuliattorneys.example', 'Free'),
  ('Sizwe Retail Group', 'it@sizweretail.example', 'Enterprise');

-- 1: open / high / Bug, first response inside the hour, being worked.
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     first_response_at, due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1001', 'Stock counts drift overnight on the despatch screen',
        'Every morning the despatch screen shows five to nine more units than the warehouse count. It started after the last release and it is costing us reconciliation time.',
        'open', 'high', 'Bug', 'Portal', 1, 'Nomsa Dlamini', 'ops@harbourlogistics.example', 2,
        datetime('now', '-5 hours'),
        datetime('now', '-5 hours', '+60 minutes'),
        datetime('now', '-5 hours', '+480 minutes'),
        datetime('now', '-5 hours'), datetime('now', '-2 hours'));

-- 2: new / urgent / Access, unassigned, inside its 15 minute clock.
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1002', 'Whole store team locked out of the admin console',
        'Nine users get "session expired" the moment they sign in. Nobody can load prices this morning.',
        'new', 'urgent', 'Access', 'Phone', 5, 'Andile Zulu', 'it@sizweretail.example', NULL,
        datetime('now', '-6 minutes', '+15 minutes'),
        datetime('now', '-6 minutes', '+120 minutes'),
        datetime('now', '-6 minutes'), datetime('now', '-6 minutes'));

-- 3: pending / normal / Billing, waiting on the customer, within SLA.
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     first_response_at, due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1003', 'Invoice INV-2041 charged twice',
        'Our card statement shows two identical charges. Please confirm the second one is refunded.',
        'pending', 'normal', 'Billing', 'Email', 2, 'Pieter van der Merwe', 'hello@karoocoffee.example', 3,
        datetime('now', '-1 day', '-4 hours'),
        datetime('now', '-1 day', '+240 minutes'),
        datetime('now', '-1 day', '+1440 minutes'),
        datetime('now', '-1 day', '-4 hours'), datetime('now', '-18 hours'));

-- 4: resolved / low / Question, answered then resolved, both clocks met.
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     first_response_at, resolved_at, due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1004', 'Can we export matter notes to PDF?',
        'We need a printable summary per matter for the file room.',
        'resolved', 'low', 'Question', 'Portal', 4, 'Thuli Ngcobo', 'admin@thuliattorneys.example', 2,
        datetime('now', '-3 days', '+90 minutes'),
        datetime('now', '-3 days', '+3 hours'),
        datetime('now', '-3 days', '+480 minutes'),
        datetime('now', '-3 days', '+2880 minutes'),
        datetime('now', '-3 days'), datetime('now', '-3 days', '+3 hours'));

-- 5: open / normal / Bug, first response late, resolution clock still running.
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     first_response_at, due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1005', 'Appointment reminders arrive a day late',
        'Patients with Monday appointments got their SMS on Tuesday. Two of them missed their slot.',
        'open', 'normal', 'Bug', 'Portal', 3, 'Ayesha Patel', 'reception@umhlangadental.example', 3,
        datetime('now', '-2 days', '+7 hours'),
        datetime('now', '-2 days', '+240 minutes'),
        datetime('now', '-2 days', '+1440 minutes'),
        datetime('now', '-2 days'), datetime('now', '-1 day'));

-- 6: closed / low / Other, handled and closed.
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     first_response_at, resolved_at, closed_at,
                     due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1006', 'Add a second contact to our account',
        'Please add our night-shift supervisor to the account notifications.',
        'closed', 'low', 'Other', 'Email', 1, 'Nomsa Dlamini', 'ops@harbourlogistics.example', 2,
        datetime('now', '-9 days', '+2 hours'),
        datetime('now', '-9 days', '+6 hours'),
        datetime('now', '-8 days'),
        datetime('now', '-9 days', '+480 minutes'),
        datetime('now', '-9 days', '+2880 minutes'),
        datetime('now', '-9 days'), datetime('now', '-8 days'));

-- 7: new / high, never answered, already past its first-response clock (breach).
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1007', 'Price list upload fails at 400 rows',
        'The bulk price upload stops at row 400 with no message. We have 900 products to load before Monday.',
        'new', 'high', 'Question', 'Portal', 5, 'Lindiwe Khumalo', 'it@sizweretail.example', NULL,
        datetime('now', '-4 hours', '+60 minutes'),
        datetime('now', '-4 hours', '+480 minutes'),
        datetime('now', '-4 hours'), datetime('now', '-4 hours'));

-- 8: open / urgent / Billing, answered inside 15 minutes, resolution still open.
INSERT INTO tickets (reference, subject, description, status, priority, category, channel, client_id,
                     requester_name, requester_email, assignee_id,
                     first_response_at, due_first_response, due_resolution, created_at, updated_at)
VALUES ('DSK-1008', 'Card payment failing on the subscription page',
        'Every attempt returns "payment declined" but the bank says the card is fine. We cannot renew today.',
        'open', 'urgent', 'Billing', 'Phone', 2, 'Pieter van der Merwe', 'hello@karoocoffee.example', 1,
        datetime('now', '-40 minutes'),
        datetime('now', '-3 hours', '+15 minutes'),
        datetime('now', '-3 hours', '+120 minutes'),
        datetime('now', '-3 hours'), datetime('now', '-35 minutes'));

INSERT INTO messages (ticket_id, author_kind, author_id, author_name, body, internal, created_at) VALUES
  (1, 'customer', NULL, 'Nomsa Dlamini', 'Every morning the despatch screen shows five to nine more units than the warehouse count. It started after the last release.', 0, datetime('now', '-5 hours')),
  (1, 'agent', 2, 'Sipho Ndlovu', 'Thanks Nomsa — I can reproduce it on the staging copy. It looks like the release summaries run before the stock movement rows are committed. I am tracing the job now.', 0, datetime('now', '-5 hours')),
  (1, 'agent', 2, 'Sipho Ndlovu', 'Reproduced: the nightly summary job reads movements with a stale timestamp window. Fix is in review, will ship with tomorrow morning deploy.', 1, datetime('now', '-2 hours')),

  (2, 'system', NULL, 'System', 'Ticket created from a phone call by Sipho Ndlovu.', 1, datetime('now', '-6 minutes')),

  (3, 'customer', NULL, 'Pieter van der Merwe', 'Our card statement shows two identical charges for INV-2041.', 0, datetime('now', '-1 day', '-4 hours')),
  (3, 'agent', 3, 'Lebo Mokoena', 'I can see both captures on our side. The duplicate is reversing today; please send the statement line so I can attach it to the refund.', 0, datetime('now', '-1 day', '-4 hours')),
  (3, 'agent', 3, 'Lebo Mokoena', 'Refund raised with the gateway, waiting on their 48 hour window.', 1, datetime('now', '-18 hours')),

  (4, 'customer', NULL, 'Thuli Ngcobo', 'We need a printable summary per matter for the file room.', 0, datetime('now', '-3 days')),
  (4, 'agent', 2, 'Sipho Ndlovu', 'Yes — open the matter, choose Print summary. It exports the notes and the client details to a PDF in one step.', 0, datetime('now', '-3 days', '+90 minutes')),

  (5, 'customer', NULL, 'Ayesha Patel', 'Patients with Monday appointments got their SMS on Tuesday.', 0, datetime('now', '-2 days')),
  (5, 'agent', 3, 'Lebo Mokoena', 'Sorry about that — the reminder queue is running eight hours behind the schedule. We are draining it and I will confirm when it is back in line.', 0, datetime('now', '-2 days', '+7 hours')),

  (6, 'customer', NULL, 'Nomsa Dlamini', 'Please add our night-shift supervisor to the account notifications.', 0, datetime('now', '-9 days')),
  (6, 'agent', 2, 'Sipho Ndlovu', 'Done — the account now notifies both contacts. Closing this one off.', 0, datetime('now', '-9 days', '+2 hours')),

  (8, 'customer', NULL, 'Pieter van der Merwe', 'Card payment failing on the subscription page. The bank says the card is fine.', 0, datetime('now', '-3 hours')),
  (8, 'agent', 1, 'Thandi Mlambo', 'That is our gateway: it rejected the batch after a timeout. I am retrying the renewal manually now and will send the receipt.', 0, datetime('now', '-40 minutes'));

INSERT INTO kb_articles (slug, title, category, summary, body, published) VALUES
  ('reset-your-password', 'Reset your password', 'Access',
   'How to set a new password when you cannot sign in.',
   'Open the sign-in screen and choose Forgot password. The reset link is valid for 30 minutes and can only be used once. If the email does not arrive, check the spam folder, then ask your administrator to confirm the address on the account.', 1),
  ('bulk-upload-limits', 'Bulk upload limits', 'Product',
   'Row limits, file formats and what to do when an upload stops early.',
   'Bulk uploads accept CSV up to 5,000 rows and 8 MB. Every upload is validated before it is applied, so a rejected file never leaves the data half-loaded. If the browser closes mid-upload, re-open the upload page: the run continues on the server and its status is shown there.', 1),
  ('invoice-payments', 'How payments are applied to invoices', 'Billing',
   'The order payments are matched, and why an invoice can stay open briefly.',
   'Payments are matched to the oldest open invoice first, then by reference. A card payment can show as pending for up to 48 hours while the gateway settles; the invoice stays open until that settlement arrives. Nothing is charged twice — a duplicate capture is reversed automatically.', 1),
  ('sla-response-times', 'Our response times', 'Support',
   'The first response and resolution targets for each priority.',
   'Urgent tickets get a first response in 15 minutes and a resolution target of two hours. High is one hour and eight hours, normal is four hours and one working day, and low is eight hours and two working days. Clocks start when the ticket is created and pause while we are waiting on you.', 1),
  ('sms-reminders-delayed', 'Appointment reminders running late', 'Product',
   'Why reminders can arrive after the appointment.',
   'Reminders are queued 24 hours before the appointment. A provider delay can push the queue behind schedule; the queue page shows the delay in minutes. If reminders are more than three hours late, raise an urgent ticket so the queue can be drained.', 1),
  ('export-data', 'Exporting your data', 'Product',
   'What can be exported, and in which formats.',
   'Invoices, customers and product lists export to CSV from their list screens. Matter summaries export to PDF from the matter itself. Exports include only the records your account can see, and large exports arrive by email within an hour.', 0);

INSERT INTO events (actor, action, entity, entity_id, detail, created_at) VALUES
  ('Thandi Mlambo', 'SignIn', 'User', '1', NULL, datetime('now', '-9 days')),
  ('Sipho Ndlovu', 'TicketCreated', 'Ticket', '1', 'DSK-1001 · Stock counts drift overnight', datetime('now', '-5 hours')),
  ('Sipho Ndlovu', 'Reply', 'Ticket', '1', 'First response', datetime('now', '-5 hours')),
  ('Lebo Mokoena', 'StatusChange', 'Ticket', '3', 'open → pending', datetime('now', '-18 hours')),
  ('Sipho Ndlovu', 'StatusChange', 'Ticket', '4', 'open → resolved', datetime('now', '-3 days', '+3 hours')),
  ('System', 'TicketCreated', 'Ticket', '8', 'DSK-1008 · Card payment failing', datetime('now', '-3 hours'));
