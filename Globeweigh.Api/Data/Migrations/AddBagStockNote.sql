-- Bag stock notes (Stock > Current Stock > Bags > Bag History > Add Note): a free-text
-- note a user drops into the bag history, optionally about one product. It moves no
-- bags — it is there to explain the figures around it ("delivery short by a box").
-- Idempotent; run once against GbEvergreen. Requires AddBagStock.sql.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF OBJECT_ID('dbo.BagStockNote') IS NULL
    CREATE TABLE dbo.BagStockNote (
        id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_BagStockNote PRIMARY KEY,
        Note        nvarchar(500) NOT NULL,
        ProductId   int NULL,
        CreatedById int NULL,
        DateCreated datetime NOT NULL,
        DateDeleted datetime NULL
    );
GO
