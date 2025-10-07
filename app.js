// app.js
require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const { Pool } = require('pg');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const app = express();
app.use(bodyParser.json());

const PORT = process.env.PORT || 3000;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: parseInt(process.env.SMTP_PORT || '587') === 465,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// --- Helpers ---
function genToken() {
  return crypto.randomBytes(24).toString('hex');
}

function shuffleArray(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function ensureTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS participants (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT,
      verified BOOLEAN DEFAULT FALSE,
      opt_in BOOLEAN DEFAULT TRUE,
      prayer_request TEXT,
      verification_token TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      last_matched TIMESTAMP
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS matches (
      id SERIAL PRIMARY KEY,
      sender_id INT NOT NULL REFERENCES participants(id),
      target_id INT NOT NULL REFERENCES participants(id),
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
}

async function sendEmail({ to, subject, text, html }) {
  return transporter.sendMail({
    from: process.env.EMAIL_FROM,
    to,
    subject,
    text,
    html,
  });
}

ensureTables().catch(err => {
  console.error('Failed to ensure DB tables:', err);
  process.exit(1);
});

// Health
app.get('/', (req, res) => res.send('Prayer Match server running'));

// 1) Register
app.post('/register', async (req, res) => {
  try {
    const { email, name, prayer_request } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });

    const token = genToken();
    const lowerEmail = email.toLowerCase();

    await pool.query(
      `INSERT INTO participants (email, name, prayer_request, verification_token)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email)
       DO UPDATE SET name = EXCLUDED.name, prayer_request = EXCLUDED.prayer_request, verification_token = EXCLUDED.verification_token, verified = FALSE;`,
      [lowerEmail, name || null, prayer_request || null, token]
    );

    const verifyUrl = `${process.env.HOST_URL}/verify?token=${token}&email=${encodeURIComponent(lowerEmail)}&secret=${process.env.VERIFICATION_SECRET}`;
    const subject = 'Verify your email for Secret Prayer Partners';
    const html = `<p>Thanks for signing up${name ? `, ${name}` : ''}.</p>
                  <p>Click to verify your email and be included in matching:</p>
                  <p><a href="${verifyUrl}">${verifyUrl}</a></p>`;
    const text = `Verify here: ${verifyUrl}`;

    await sendEmail({ to: lowerEmail, subject, text, html });

    return res.json({ message: 'Verification email sent (check spam if you do not see it).' });
  } catch (err) {
    console.error('register error', err);
    return res.status(500).json({ error: 'Internal error' });
  }
});

// 2) Verify
app.get('/verify', async (req, res) => {
  try {
    const { token, email, secret } = req.query;
    if (!token || !email || !secret) return res.status(400).send('Missing token, email, or secret.');
    if (secret !== process.env.VERIFICATION_SECRET) return res.status(403).send('Invalid verification secret.');

    const result = await pool.query('SELECT id FROM participants WHERE email = $1 AND verification_token = $2', [email.toLowerCase(), token]);
    if (!result.rows.length) return res.status(400).send('Invalid token or email.');

    await pool.query('UPDATE participants SET verified = TRUE, verification_token = NULL WHERE id = $1', [result.rows[0].id]);

    return res.send('Email verified — thank you! You will be included in the next match.');
  } catch (err) {
    console.error('verify error', err);
    return res.status(500).send('Internal error');
  }
});

// 3) Update/Add prayer request
app.post('/update-request', async (req, res) => {
  try {
    const { email, prayer_request } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });

    const lowerEmail = email.toLowerCase();
    const p = await pool.query('SELECT id, verified FROM participants WHERE email = $1', [lowerEmail]);
    if (!p.rows.length) return res.status(404).json({ error: 'Participant not found' });
    if (!p.rows[0].verified) return res.status(403).json({ error: 'Email not verified yet' });

    await pool.query('UPDATE participants SET prayer_request = $1 WHERE id = $2', [prayer_request || null, p.rows[0].id]);
    return res.json({ message: 'Prayer request saved.' });
  } catch (err) {
    console.error('update-request error', err);
    return res.status(500).json({ error: 'Internal error' });
  }
});

// 4) Unsubscribe
app.get('/unsubscribe', async (req, res) => {
  try {
    const { email } = req.query;
    if (!email) return res.status(400).send('Missing email.');
    await pool.query('UPDATE participants SET opt_in = FALSE WHERE email = $1', [email.toLowerCase()]);
    return res.send('You have been unsubscribed from future matches.');
  } catch (err) {
    console.error('unsubscribe error', err);
    return res.status(500).send('Internal error');
  }
});

function checkAdmin(req) {
  const key = req.query.key || req.headers['x-admin-key'];
  return key && key === process.env.ADMIN_KEY;
}

// 5) Admin: run matching
app.post('/admin/run-matching', async (req, res) => {
  try {
    if (!checkAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });

    const result = await pool.query('SELECT id, email, name, prayer_request FROM participants WHERE verified = TRUE AND opt_in = TRUE ORDER BY id');
    const participants = result.rows;
    if (participants.length < 2) return res.status(400).json({ error: 'Need at least 2 verified participants to match.' });

    const shuffled = shuffleArray(participants.slice());
    const assignments = [];
    for (let i = 0; i < shuffled.length; i++) {
      const sender = shuffled[i];
      const target = shuffled[(i + 1) % shuffled.length];
      assignments.push({ sender, target });
    }

    const insertMatchText = 'INSERT INTO matches (sender_id, target_id) VALUES ($1, $2)';
    const updateLastMatchedText = 'UPDATE participants SET last_matched = NOW() WHERE id = $1';

    const emailPromises = assignments.map(async ({ sender, target }) => {
      await pool.query(insertMatchText, [sender.id, target.id]);
      await pool.query(updateLastMatchedText, [sender.id]);

      const subject = 'Your Secret Prayer Partner — new assignment';
      const text = `Hi ${sender.name || ''},

Your secret prayer partner to pray for is:
Name: ${target.name || '(no name)'}
Email: ${target.email}

Their prayer request:
${target.prayer_request || '(No prayer request provided.)'}

Please keep this assignment private.

To unsubscribe: ${process.env.HOST_URL}/unsubscribe?email=${encodeURIComponent(sender.email)}
`;
      const html = `<p>Hi ${sender.name || ''},</p>
<p><strong>Your secret prayer partner to pray for is:</strong></p>
<p>Name: ${target.name || '(no name)'}<br/>Email: ${target.email}</p>
<p><strong>Their prayer request:</strong><br/>${target.prayer_request || '(No prayer request provided.)'}</p>
<p>Please keep this assignment private.</p>
<p><a href="${process.env.HOST_URL}/unsubscribe?email=${encodeURIComponent(sender.email)}">Unsubscribe</a></p>`;

      try {
        await sendEmail({ to: sender.email, subject, text, html });
        return { to: sender.email, status: 'sent' };
      } catch (mailErr) {
        console.error('Failed sending to', sender.email, mailErr);
        return { to: sender.email, status: 'error', error: String(mailErr) };
      }
    });

    const sendResults = await Promise.all(emailPromises);

    return res.json({
      message: `Matched and attempted to email ${assignments.length} participants.`,
      sent: sendResults,
    });
  } catch (err) {
    console.error('run-matching error', err);
    return res.status(500).json({ error: 'Internal error' });
  }
});

// 6) Admin: list participants
app.get('/admin/participants', async (req, res) => {
  try {
    if (!checkAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });
    const r = await pool.query('SELECT id, email, name, verified, opt_in, prayer_request, created_at, last_matched FROM participants ORDER BY id');
    return res.json(r.rows);
  } catch (err) {
    console.error('participants error', err);
    return res.status(500).json({ error: 'Internal error' });
  }
});

app.listen(PORT, () => {
  console.log(`Prayer Match server listening on port ${PORT}`);
});
