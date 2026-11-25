-- Bag stock (TauriAdmin Stock module): a count of EMPTY bags per finished product.
-- Production uses the bags up (each pallet made takes the product's UPP off the count);
-- nothing is written at production time — the count is derived (see BagStockController):
--   latest made-current bag take's count + bags received since - pallets made since x UPP.
-- BagStockEntry is one bag stock take ('Take') or one delivery of bags ('Received');
-- BagStockEntryItem is one product's quantity on it. A take changes nothing until it is
-- made current (DateApplied); a delivery is applied the moment it is saved.
-- Idempotent; run once against GbEvergreen.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF OBJECT_ID('dbo.BagStockEntry') IS NULL
    CREATE TABLE dbo.BagStockEntry (
        id          int IDENTITY(1,1) NOT NULL CONSTRAINT PK_BagStockEntry PRIMARY KEY,
        EntryType   varchar(10) NOT NULL CONSTRAINT CK_BagStockEntry_Type CHECK (EntryType IN ('Take', 'Received')),
        CreatedById int NULL,
        DateCreated datetime NOT NULL,
        DateApplied datetime NULL,
        DateDeleted datetime NULL
    );
GO

IF OBJECT_ID('dbo.BagStockEntryItem') IS NULL
    CREATE TABLE dbo.BagStockEntryItem (
        id              int IDENTITY(1,1) NOT NULL CONSTRAINT PK_BagStockEntryItem PRIMARY KEY,
        BagStockEntryId int NOT NULL CONSTRAINT FK_BagStockEntryItem_Entry
            REFERENCES dbo.BagStockEntry (id) ON DELETE CASCADE,
        ProductId       int NOT NULL,
        Quantity        int NOT NULL,
        -- Take items only: the system's count at the moment the take was made current,
        -- so the history can show the difference the count made.
        SystemQuantity  int NULL,
        DateCreated     datetime NOT NULL
    );
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_BagStockEntryItem_Entry')
    CREATE INDEX IX_BagStockEntryItem_Entry ON dbo.BagStockEntryItem (BagStockEntryId);
GO
