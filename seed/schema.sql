-- Schema for the products catalog.
--
-- Pagination strategy: keyset (a.k.a. "seek") pagination on (created_at DESC, id DESC).
-- We never use OFFSET, so we need an index that already gives rows in exactly the
-- order we serve them in, otherwise every page is a full sort.
--
-- id is a normal auto-incrementing identity. We don't use it for anything semantic,
-- it just exists to break ties when two rows have the exact same created_at
-- (timestamps only have microsecond resolution, and bulk inserts/seeds can collide).

DROP TABLE IF EXISTS products;

CREATE TABLE products (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name        TEXT           NOT NULL,
    category    TEXT           NOT NULL,
    price       NUMERIC(10,2)  NOT NULL,
    created_at  TIMESTAMPTZ    NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ    NOT NULL DEFAULT now()
);

-- Supports: "all products, newest first" with a keyset cursor.
-- (created_at, id) both DESC matches the exact sort + tiebreak order we query with,
-- so Postgres can walk the index directly instead of sorting in memory.
CREATE INDEX idx_products_created_id
    ON products (created_at DESC, id DESC);

-- Supports: "products in category X, newest first" with a keyset cursor.
-- category as the leading column lets Postgres jump straight to that category's
-- slice of the index, then walk it in the right order.
CREATE INDEX idx_products_category_created_id
    ON products (category, created_at DESC, id DESC);

-- Used by the "browse categories" dropdown in the UI.
CREATE INDEX idx_products_category ON products (category);
