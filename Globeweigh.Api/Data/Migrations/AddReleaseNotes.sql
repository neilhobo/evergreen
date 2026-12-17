-- Release notes: a draft per deploy, reviewed and published from Super Admin > Release notes,
-- shown to staff in the What's new panel (TauriAdmin sidebar).
--
-- dbo.AppRelease      one row per deploy that carried a draft (release-notes/draft.json, shipped
--                     as release-notes-pending.json and imported by the API when it starts).
--                     Status 0 = Draft (staff see nothing), 1 = Published, 2 = Skipped.
-- dbo.ReleaseNote     one line of a release. Audience 0 = everyone, 1 = office admins, 2 = hidden.
--                     Feature = the staged feature (dbo.FeatureFlag name) the line sits behind:
--                     it is held until that flag is on. VisibleFrom = when the line first became
--                     readable (publish, or the flag being switched on) - what "new to you" is
--                     measured against.
-- dbo.ReleaseNoteSeen when each user last dismissed the What's new panel.
--
-- See Controllers/ReleaseNotesController.cs and Services/ReleaseDraftImporter.cs.
IF OBJECT_ID('dbo.AppRelease') IS NULL
    CREATE TABLE dbo.AppRelease (
        Id            int IDENTITY(1,1) NOT NULL CONSTRAINT PK_AppRelease PRIMARY KEY,
        Version       nvarchar(40)  NOT NULL CONSTRAINT UQ_AppRelease_Version UNIQUE,
        DateCreated   datetime      NOT NULL CONSTRAINT DF_AppRelease_DateCreated DEFAULT (getdate()),
        Status        tinyint       NOT NULL CONSTRAINT DF_AppRelease_Status DEFAULT (0),
        DatePublished datetime      NULL,
        PublishedById int           NULL,
        EmailTo       nvarchar(500) NULL,
        DateEmailed   datetime      NULL
    );
GO
IF OBJECT_ID('dbo.ReleaseNote') IS NULL
    CREATE TABLE dbo.ReleaseNote (
        Id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_ReleaseNote PRIMARY KEY,
        ReleaseId   int            NOT NULL CONSTRAINT FK_ReleaseNote_AppRelease REFERENCES dbo.AppRelease (Id),
        SortOrder   int            NOT NULL CONSTRAINT DF_ReleaseNote_SortOrder DEFAULT (0),
        Kind        nvarchar(20)   NOT NULL,
        Title       nvarchar(200)  NOT NULL,
        Body        nvarchar(1000) NULL,
        Area        nvarchar(100)  NULL,
        Audience    tinyint        NOT NULL CONSTRAINT DF_ReleaseNote_Audience DEFAULT (0),
        Feature     nvarchar(100)  NULL,
        VisibleFrom datetime       NULL
    );
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ReleaseNote_ReleaseId' AND object_id = OBJECT_ID('dbo.ReleaseNote'))
    CREATE INDEX IX_ReleaseNote_ReleaseId ON dbo.ReleaseNote (ReleaseId);
GO
IF OBJECT_ID('dbo.ReleaseNoteSeen') IS NULL
    CREATE TABLE dbo.ReleaseNoteSeen (
        UserId int      NOT NULL CONSTRAINT PK_ReleaseNoteSeen PRIMARY KEY,
        SeenAt datetime NOT NULL
    );
GO
