-- Apply after the existing crew, FIXR and operations schemas.
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS mission_categories(name TEXT PRIMARY KEY);
INSERT OR IGNORE INTO mission_categories VALUES ('Getting Started'),('Social Media'),('Ticket Promotion'),('In-Person Promotion'),('Event Preparation'),('Community Engagement'),('Content Creation'),('Sales Milestones'),('Special Challenges');
CREATE TABLE IF NOT EXISTS mission_messages(id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL);
INSERT OR IGNORE INTO mission_messages VALUES ('invite','Invite a friend','Who’s coming to {{event_name}} with me? {{event_date}} at {{venue_name}}. Get your ticket here: {{fixr_link}}');
CREATE TABLE IF NOT EXISTS missions(
 id TEXT PRIMARY KEY,title TEXT NOT NULL,category TEXT NOT NULL REFERENCES mission_categories(name),
 xp INTEGER NOT NULL CHECK(xp BETWEEN 1 AND 10000),
 mode TEXT NOT NULL CHECK(mode IN ('self','evidence','profile','link','library','sales','training')),
 frequency TEXT NOT NULL CHECK(frequency IN ('once','event','daily','weekly')),
 event TEXT REFERENCES crew_events(id), starts INTEGER NOT NULL DEFAULT 0, ends INTEGER,
 cap INTEGER CHECK(cap>0), minimum_sales INTEGER NOT NULL DEFAULT 0 CHECK(minimum_sales>=0),
 status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','draft','template','archived')),
 instructions TEXT NOT NULL DEFAULT '', resource TEXT NOT NULL DEFAULT '', message TEXT REFERENCES mission_messages(id),
 targeted INTEGER NOT NULL DEFAULT 0 CHECK(targeted IN (0,1)), campaign TEXT NOT NULL DEFAULT '',
 CHECK(ends IS NULL OR ends>starts), CHECK(frequency!='once' OR event IS NULL)
);
CREATE TABLE IF NOT EXISTS mission_assignments(
 mission TEXT REFERENCES missions(id), email TEXT NOT NULL, PRIMARY KEY(mission,email)
);
CREATE TABLE IF NOT EXISTS mission_progress(
 id INTEGER PRIMARY KEY, email TEXT NOT NULL, mission TEXT NOT NULL REFERENCES missions(id),
 event TEXT NOT NULL, period TEXT NOT NULL, title TEXT NOT NULL, mode TEXT NOT NULL,
 xp INTEGER NOT NULL CHECK(xp>0), status TEXT NOT NULL CHECK(status IN ('approved','pending','rejected','reopened')),
 updated INTEGER NOT NULL DEFAULT(unixepoch()), feedback TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
 UNIQUE(email,mission,event,period)
);
CREATE INDEX IF NOT EXISTS mission_review ON mission_progress(status,updated);
CREATE TABLE IF NOT EXISTS mission_evidence(
 progress INTEGER REFERENCES mission_progress(id), revision INTEGER NOT NULL, url TEXT, notes TEXT, image TEXT,
 PRIMARY KEY(progress,revision)
);
CREATE TABLE IF NOT EXISTS engagement_ledger(
 id INTEGER PRIMARY KEY, email TEXT NOT NULL, event TEXT NOT NULL DEFAULT '', progress INTEGER REFERENCES mission_progress(id),
 revision INTEGER, request TEXT UNIQUE, source TEXT NOT NULL CHECK(source IN ('self','verified','admin')), delta INTEGER NOT NULL CHECK(delta<>0),
 reason TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()), reversal INTEGER UNIQUE REFERENCES engagement_ledger(id),
 UNIQUE(progress,revision)
);
CREATE INDEX IF NOT EXISTS engagement_by_user ON engagement_ledger(email,event,created);
CREATE TABLE IF NOT EXISTS mission_audit(
 id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, reason TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE IF NOT EXISTS engagement_badges(name TEXT PRIMARY KEY,threshold INTEGER NOT NULL CHECK(threshold>=0),enabled INTEGER NOT NULL DEFAULT 1);
INSERT OR IGNORE INTO engagement_badges(name,threshold) VALUES('Clocked In',0),('On Shift',100),('Making Moves',250),('After Hours',500),('Night Shifter',1000),('Knockout',2500);
CREATE TABLE IF NOT EXISTS engagement_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
INSERT OR IGNORE INTO engagement_settings VALUES('leaderboard','off');
CREATE TABLE IF NOT EXISTS engagement_preferences(email TEXT PRIMARY KEY,reminders TEXT NOT NULL CHECK(reminders IN ('off','daily','weekly')));
CREATE TABLE IF NOT EXISTS engagement_delivery(email TEXT,notice TEXT,created INTEGER DEFAULT(unixepoch()),PRIMARY KEY(email,notice));
CREATE TABLE IF NOT EXISTS sales_training(email TEXT PRIMARY KEY,step INTEGER NOT NULL CHECK(step BETWEEN 1 AND 3),answers INTEGER NOT NULL DEFAULT 0 CHECK(answers BETWEEN 0 AND 7));
CREATE TABLE IF NOT EXISTS sales_content(event TEXT PRIMARY KEY,content TEXT NOT NULL CHECK(json_valid(content)));
INSERT OR IGNORE INTO missions(id,title,category,xp,mode,frequency,minimum_sales) VALUES
 ('profile','Complete your promoter profile','Getting Started',25,'profile','once',0),
 ('activate','Activate your FIXR rep account','Getting Started',50,'evidence','once',0),
 ('link','Access your unique FIXR link','Getting Started',10,'link','once',0),
 ('library','Explore the promotional asset library','Getting Started',15,'library','once',0),
 ('story','Post your first event Instagram story','Social Media',50,'self','event',0),
 ('friends','Personally invite 3 friends','In-Person Promotion',30,'self','event',0),
 ('group','Share the event in a relevant university group','Community Engagement',30,'self','event',0),
 ('reel','Repost the latest KNOCK KNOCK reel','Social Media',20,'self','event',0),
 ('share','Add your FIXR link to an Instagram story','Ticket Promotion',30,'self','event',0),
 ('info','Familiarise yourself with the event information','Event Preparation',15,'self','event',0),
 ('first','Generate your first verified ticket sale','Sales Milestones',100,'sales','event',1),
 ('talk-v1','Sales 01 — Talk the Talk','Getting Started',50,'training','once',0);
-- Optional countdown campaign. Templates require publication from Mission Control.
INSERT OR IGNORE INTO missions(id,title,category,xp,mode,frequency,status,campaign,resource,message,instructions)
 SELECT 'countdown-'||days,'Share the '||days||'-day countdown story','Social Media',50,'self','event','template','Countdown',
 '/crew/countdown/night-shift-'||days||'-days-'||design||'.png','invite',
 'Download the story, add your personal FIXR link and post it on Instagram.'
 FROM (SELECT 30 days,'ice-cube' design UNION ALL SELECT 20,'heart' UNION ALL SELECT 15,'martini' UNION ALL SELECT 10,'disco-ball' UNION ALL SELECT 7,'knock-knock');
CREATE TRIGGER IF NOT EXISTS mission_earn AFTER INSERT ON mission_progress WHEN NEW.status='approved'
BEGIN
 INSERT INTO engagement_ledger(email,event,progress,revision,source,delta,reason)
 VALUES(NEW.email,NEW.event,NEW.id,NEW.revision,CASE NEW.mode WHEN 'self' THEN 'self' WHEN 'evidence' THEN 'admin' ELSE 'verified' END,NEW.xp,NEW.title);
END;
CREATE TRIGGER IF NOT EXISTS mission_change AFTER UPDATE OF status ON mission_progress
WHEN (OLD.status='approved')<>(NEW.status='approved')
BEGIN
 INSERT INTO engagement_ledger(email,event,progress,revision,source,delta,reason)
 VALUES(NEW.email,NEW.event,NEW.id,NEW.revision,CASE NEW.mode WHEN 'self' THEN 'self' WHEN 'evidence' THEN 'admin' ELSE 'verified' END,
 CASE WHEN NEW.status='approved' THEN NEW.xp ELSE -OLD.xp END,
 NEW.title||CASE WHEN NEW.feedback<>'' THEN ' · '||NEW.feedback WHEN NEW.status='approved' THEN '' ELSE ' · reversed' END);
END;
CREATE VIEW IF NOT EXISTS mission_eligible AS
 SELECT u.email,m.*,coalesce(l.event,'') AS scope,coalesce(r.sold,0) AS verified
 FROM crew_users u JOIN missions m ON m.status='published'
 LEFT JOIN crew_links l ON l.user=u.email AND m.frequency<>'once' AND (m.event IS NULL OR m.event=l.event)
 LEFT JOIN crew_fixr_reps r ON r.email=u.email AND r.event=l.event
 WHERE (m.frequency='once' OR l.event IS NOT NULL)
 AND (m.targeted=0 OR EXISTS(SELECT 1 FROM mission_assignments a WHERE a.email=u.email AND a.mission=m.id))
 AND (m.mode='sales' OR m.minimum_sales<=coalesce(r.sold,0));
CREATE VIEW IF NOT EXISTS mission_automatic AS
 SELECT email,id,scope,title,mode,xp,verified FROM mission_eligible
 WHERE starts<=unixepoch() AND (ends IS NULL OR ends>unixepoch())
 AND (mode='profile' OR (mode='sales' AND verified>=minimum_sales)
 OR (mode='training' AND EXISTS(SELECT 1 FROM sales_training t WHERE t.email=mission_eligible.email AND answers=7)));
CREATE TRIGGER IF NOT EXISTS mission_fixr_insert AFTER INSERT ON crew_fixr_reps
BEGIN
 INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
 SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic WHERE email=NEW.email AND scope=NEW.event AND mode='sales'
 AND NOT EXISTS(SELECT 1 FROM mission_progress p WHERE p.email=NEW.email AND p.event=NEW.event AND p.mission=mission_automatic.id AND p.period='');
 UPDATE mission_progress SET status='approved',revision=revision+1,updated=unixepoch(),feedback=''
 WHERE email=NEW.email AND event=NEW.event AND mode='sales' AND status='reopened'
 AND mission IN (SELECT id FROM mission_automatic WHERE email=NEW.email AND scope=NEW.event);
END;
CREATE TRIGGER IF NOT EXISTS mission_fixr_refund AFTER UPDATE OF sold ON crew_fixr_reps
BEGIN
 UPDATE mission_progress SET status='reopened',revision=revision+1,updated=unixepoch(),feedback='FIXR sales revised'
 WHERE email=NEW.email AND event=NEW.event AND mode='sales' AND status='approved'
 AND mission IN (SELECT id FROM missions WHERE minimum_sales>NEW.sold);
 INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
 SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic WHERE email=NEW.email AND scope=NEW.event AND mode='sales'
 AND NOT EXISTS(SELECT 1 FROM mission_progress p WHERE p.email=NEW.email AND p.event=NEW.event AND p.mission=mission_automatic.id AND p.period='');
 UPDATE mission_progress SET status='approved',revision=revision+1,updated=unixepoch(),feedback=''
 WHERE email=NEW.email AND event=NEW.event AND mode='sales' AND status='reopened'
 AND mission IN (SELECT id FROM mission_automatic WHERE email=NEW.email AND scope=NEW.event);
END;
CREATE TRIGGER IF NOT EXISTS mission_fixr_removed AFTER DELETE ON crew_fixr_reps
BEGIN
 UPDATE mission_progress SET status='reopened',revision=revision+1,updated=unixepoch(),feedback='FIXR record removed'
 WHERE email=OLD.email AND event=OLD.event AND mode='sales' AND status='approved';
END;
CREATE TRIGGER IF NOT EXISTS mission_assignment AFTER INSERT ON crew_links
BEGIN
 INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
 SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic WHERE email=NEW.user AND scope=NEW.event
 AND NOT EXISTS(SELECT 1 FROM mission_progress p WHERE p.email=NEW.user AND p.event=NEW.event AND p.mission=mission_automatic.id AND p.period='');
END;
CREATE TRIGGER IF NOT EXISTS mission_registration AFTER INSERT ON crew_users
BEGIN
 INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
 SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic WHERE email=NEW.email
 AND NOT EXISTS(SELECT 1 FROM mission_progress p WHERE p.email=NEW.email AND p.event=mission_automatic.scope AND p.mission=mission_automatic.id AND p.period='');
END;
CREATE TRIGGER IF NOT EXISTS mission_training AFTER UPDATE OF answers ON sales_training WHEN NEW.answers=7
BEGIN
 INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
 SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic WHERE email=NEW.email AND mode='training';
END;
INSERT OR IGNORE INTO mission_progress(email,mission,event,period,title,mode,xp,status)
SELECT email,id,scope,'',title,mode,xp,'approved' FROM mission_automatic;
