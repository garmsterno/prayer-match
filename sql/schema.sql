-- SQL schema for PostgreSQL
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

CREATE TABLE IF NOT EXISTS matches (
  id SERIAL PRIMARY KEY,
  sender_id INT NOT NULL REFERENCES participants(id),
  target_id INT NOT NULL REFERENCES participants(id),
  created_at TIMESTAMP DEFAULT NOW()
);
