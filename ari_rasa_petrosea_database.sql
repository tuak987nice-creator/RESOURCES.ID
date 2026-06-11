-- ARI RASA PETROSEA Hauling Tracker Database Schema
-- Derived from ARI RASA PETROSEA.html app state model

BEGIN;

CREATE TABLE IF NOT EXISTS global_settings (
    id SERIAL PRIMARY KEY,
    date DATE NOT NULL,
    shift SMALLINT NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL
);

CREATE TABLE IF NOT EXISTS sections (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    barge_name TEXT,
    barge_contractor TEXT,
    barge_commence TEXT,
    barge_castoff TEXT,
    barge_capacity INTEGER
);

CREATE TABLE IF NOT EXISTS dt_units (
    id TEXT PRIMARY KEY,
    section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    no_lambung TEXT NOT NULL,
    operator TEXT NOT NULL,
    mitra TEXT NOT NULL,
    capacity_per_rit INTEGER NOT NULL DEFAULT 20
);

CREATE TABLE IF NOT EXISTS rit_logs (
    id SERIAL PRIMARY KEY,
    dt_id TEXT NOT NULL REFERENCES dt_units(id) ON DELETE CASCADE,
    time TEXT NOT NULL,
    rit_number INTEGER NOT NULL,
    tonnage INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS archives (
    id SERIAL PRIMARY KEY,
    date DATE NOT NULL,
    shift SMALLINT NOT NULL,
    unit_count INTEGER NOT NULL,
    total_rits INTEGER NOT NULL,
    total_tons INTEGER NOT NULL,
    barge_closed TEXT
);

-- Initial seed data from default application state
INSERT INTO global_settings (date, shift, start_time, end_time)
VALUES (current_date, 1, '07:00', '19:00');

INSERT INTO sections (id, type, title, barge_name, barge_contractor, barge_commence, barge_castoff, barge_capacity)
VALUES
    ('sec-pb-1', 'PIT - BARGE', 'PIT - BARGE (Tongkang A)', 'BG. Makmur I', 'LMJ', '', '', 7500),
    ('sec-pe-1', 'PIT - EFO', 'PIT - EFO (Stockpile Utama)', NULL, NULL, NULL, NULL, NULL),
    ('sec-eb-1', 'EFO - BARGE', 'EFO - BARGE (Tongkang B)', 'BG. Makmur II', 'EAP', '', '', 7500);

COMMIT;
