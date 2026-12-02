-- Access rules (guests only / included) are shown on the public site only after the manager confirms them.
ALTER TABLE facilities ADD COLUMN rules_confirmed INTEGER NOT NULL DEFAULT 0;
