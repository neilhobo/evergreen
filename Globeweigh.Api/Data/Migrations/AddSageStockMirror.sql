-- The Sage stock (product) list mirror and the Evergreen -> Sage product mapping, behind
-- Admin > Sage Link > Products. Globeweigh.SageSidecar reads Sage's product records and PUTs
-- them to the API, which replaces dbo.SageStock; each Evergreen product is then pointed at
-- one Sage stock code (Product.SageStockCode) so an exported order line posts as that Sage
-- product instead of a free-text special item. See Data/Entities/SageStock.cs.
-- Run once against GbEvergreen. Idempotent.

IF OBJECT_ID('dbo.SageStock', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.SageStock (
        id           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SageStock PRIMARY KEY,
        StockCode    NVARCHAR(30)  NOT NULL,
        Description  NVARCHAR(60)  NULL,
        NominalCode  NVARCHAR(8)   NULL,
        TaxCode      SMALLINT      NOT NULL CONSTRAINT DF_SageStock_TaxCode DEFAULT(0),
        SalesPrice   DECIMAL(18,4) NOT NULL CONSTRAINT DF_SageStock_SalesPrice DEFAULT(0),
        UnitOfSale   NVARCHAR(20)  NULL,
        Category     NVARCHAR(30)  NULL,
        QtyInStock   DECIMAL(18,3) NOT NULL CONSTRAINT DF_SageStock_QtyInStock DEFAULT(0),
        Inactive     BIT           NOT NULL CONSTRAINT DF_SageStock_Inactive DEFAULT(0),
        FirstSeenUtc DATETIME      NOT NULL,
        LastSeenUtc  DATETIME      NOT NULL
    );
    CREATE UNIQUE INDEX UX_SageStock_StockCode ON dbo.SageStock (StockCode);
END
GO

-- The mapping: which Sage product an Evergreen product is. NULL = not mapped.
IF COL_LENGTH('dbo.Product', 'SageStockCode') IS NULL
    ALTER TABLE dbo.Product ADD SageStockCode NVARCHAR(30) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SageSyncState WHERE Entity = 'Stock')
    INSERT INTO dbo.SageSyncState (Entity) VALUES ('Stock');
GO
