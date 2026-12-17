-- Role configurations: what each role gets by default (Admin > Staff (Login) > Role Config).
--
-- One row per role + configuration that somebody has set. A missing row means the built-in
-- default for that configuration (Auth/IntercomCallAccess.cs: "IntercomCalls" is off for Sales,
-- on for every other role), so nothing is seeded here. A person's own setting
-- (GlobeweighUser.IntercomCalls, see AddGlobeweighUserIntercomCalls.sql) overrides their role's.
--
-- The configurations are a fixed list in code (each arrives with the feature behind it); this
-- table only holds what the roles have been given.
--
-- Run once against GbEvergreen. Idempotent. Additive only.
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID('dbo.GlobeweighRoleConfig', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.GlobeweighRoleConfig (
        id        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GlobeweighRoleConfig PRIMARY KEY,
        RoleId    INT          NOT NULL,   -- eUserRole: 2 Office Admin, 3 Office User, 6 Sales
        ConfigKey NVARCHAR(50) NOT NULL,   -- e.g. IntercomCalls
        Enabled   BIT          NOT NULL,
        CONSTRAINT UQ_GlobeweighRoleConfig UNIQUE (RoleId, ConfigKey)
    );
END
GO
