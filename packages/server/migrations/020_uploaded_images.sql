CREATE TABLE uploaded_images (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{43}$'),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 180),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 16777216),
  digest text NOT NULL,
  original_bytes integer NOT NULL CHECK (original_bytes BETWEEN 1 AND 41943040),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 1920),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 1920),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, digest)
);

CREATE INDEX uploaded_images_owner_created ON uploaded_images(user_id, created_at DESC, id);
