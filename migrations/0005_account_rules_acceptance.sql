-- Use an accurate name for the account-rules acceptance timestamp.
ALTER TABLE registry_users RENAME COLUMN guardian_approval_attested_at TO account_rules_accepted_at;
