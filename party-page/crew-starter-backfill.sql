-- Keep existing FIXR code assignments while reserving codes for the rest of the roster.
INSERT INTO crew_ticket_perks(email,starter_code)
SELECT email,'KK-'||upper(hex(randomblob(5)))
FROM (
  SELECT email FROM crew_users
  UNION SELECT email FROM crew_invites
  UNION SELECT email FROM crew_invite_delivery
) AS roster
WHERE NOT EXISTS (SELECT 1 FROM crew_ticket_perks p WHERE p.email=roster.email)
ON CONFLICT(email) DO NOTHING;
