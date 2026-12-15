-- Per-user grid layouts: which columns a signed-in user has chosen to hide on a grid, and the
-- widths they have dragged its columns to (the cog
-- beside Open Orders' search box > Configure grid). One row per user per grid, written the
-- first time they change it; no row means "every column", so nothing is seeded and a new grid
-- or a new column needs no schema change.
--
-- HiddenColumns holds the hidden column keys, comma-separated (hidden rather than shown, so a
-- column added to a grid later appears for everybody).
-- Run once against GbEvergreen. Idempotent.
IF OBJECT_ID('dbo.UserGridLayout', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserGridLayout (
        id            int IDENTITY(1,1) NOT NULL CONSTRAINT PK_UserGridLayout PRIMARY KEY,
        UserId        int            NOT NULL,
        -- The grid's name in the code (e.g. "dispatch.openOrders").
        GridKey       nvarchar(100)  NOT NULL,
        HiddenColumns nvarchar(max)  NOT NULL CONSTRAINT DF_UserGridLayout_Hidden DEFAULT (''),
        DateChanged   datetime       NULL,
        CONSTRAINT UQ_UserGridLayout_User_Grid UNIQUE (UserId, GridKey)
    );
END
GO
-- The widths the user has dragged columns to on that grid, as JSON: {"columnKey": pixels}.
-- NULL = none resized.
IF COL_LENGTH('dbo.UserGridLayout', 'ColumnWidths') IS NULL
    ALTER TABLE dbo.UserGridLayout ADD ColumnWidths nvarchar(max) NULL;
GO
