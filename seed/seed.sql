-- Generates 200,000 fake products.
--
-- Why this approach: a row-by-row loop (200k separate INSERT statements, even
-- inside a loop in application code) is dominated by per-statement overhead -
-- on a typical setup that's 200k round trips and 200k tiny transactions, which
-- takes minutes and hammers the WAL. Instead this is ONE set-based INSERT
-- driven by generate_series(), built entirely out of arrays + random() picks
-- inside the SELECT. Postgres plans and executes it as a single bulk write,
-- which is the same trick `COPY` uses under the hood. On a small free-tier
-- Postgres instance this finishes in low single-digit seconds for 200k rows.
--
-- Run with: psql "$DATABASE_URL" -f seed/schema.sql -f seed/seed.sql
-- or:       npm run seed   (see seed/seed.js, which just runs these two files)

INSERT INTO products (name, category, price, created_at, updated_at)
SELECT
    -- name: "<adjective> <material> <noun>", e.g. "Compact Steel Water Bottle".
    -- Not unique, but realistic-looking, and that's all the task needs.
    initcap(adjectives[1 + floor(random() * array_length(adjectives, 1))::int]) || ' ' ||
    initcap(materials[1 + floor(random() * array_length(materials, 1))::int]) || ' ' ||
    initcap(nouns[1 + floor(random() * array_length(nouns, 1))::int])
        AS name,

    categories[1 + floor(random() * array_length(categories, 1))::int]
        AS category,

    -- price between 4.99 and 504.99
    round((random() * 500 + 4.99)::numeric, 2)
        AS price,

    -- created_at spread across the last 365 days, newest-first semantics
    -- come purely from how we *query*, not from any ordering here.
    created_at,

    -- updated_at is created_at plus a random delay (0 to "now"), so it's
    -- always >= created_at, and most rows have never been "updated" again.
    created_at + (random() * (now() - created_at))
        AS updated_at

FROM (
    SELECT
        now() - (random() * interval '365 days') AS created_at
    FROM generate_series(1, 200000)
) gen,
LATERAL (SELECT ARRAY[
    'Wireless','Portable','Compact','Premium','Eco-Friendly','Heavy-Duty',
    'Adjustable','Foldable','Smart','Rechargeable','Ergonomic','Classic',
    'Professional','Lightweight','Waterproof','Multi-Purpose','Vintage','Modern'
] AS adjectives) a,
LATERAL (SELECT ARRAY[
    'Steel','Aluminum','Cotton','Bamboo','Leather','Plastic','Ceramic',
    'Carbon-Fiber','Glass','Silicone','Wood','Mesh'
] AS materials) m,
LATERAL (SELECT ARRAY[
    'Water Bottle','Backpack','Speaker','Desk Lamp','Office Chair','Headphones',
    'Coffee Mug','Yoga Mat','Phone Stand','Keyboard','Notebook','Charger Cable',
    'Sneakers','Jacket','Sunglasses','Cutting Board','Garden Hose','Tool Kit',
    'Picture Frame','Throw Pillow','Storage Bin','Power Bank','Bike Helmet',
    'Cookware Set'
] AS nouns) n,
LATERAL (SELECT ARRAY[
    'Electronics','Home & Kitchen','Sports & Outdoors','Books','Toys & Games',
    'Clothing','Beauty','Grocery','Automotive','Office Supplies','Pet Supplies',
    'Garden & Outdoor','Health & Personal Care','Music & Instruments','Tools & Hardware'
] AS categories) c;

ANALYZE products;
