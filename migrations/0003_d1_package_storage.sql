-- Store small package tarballs directly in D1.
-- Cloudflare D1 has a 2,000,000-byte maximum row size.
ALTER TABLE package_versions ADD COLUMN tarball_blob BLOB;
