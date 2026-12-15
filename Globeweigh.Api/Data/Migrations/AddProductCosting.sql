-- Product costing (Products > Costing, staged under the ProductCosting feature flag): what a bag
-- costs to make, set against every costing zone's price. Carries Evergreen's "Product Pricing
-- Structure Nov 2026" workbook into the app.
--
--   CostMaterial         a raw material and its price (peat and bark per CBM; additives per pack)
--   CostRates            one row: pallet, hooding, labour, CBM per pallet, the euro rate
--   ProductCost          one row per costed product: pack details, bag cost, which raw material
--   ProductCostMaterial  how many kg of each additive go into a cube of that product (0 = none)
--
-- Seeds the workbook's materials, rates and the products that match an app product exactly by
-- SKU and bag size. Run once against GbEvergreen. Idempotent.
--
-- See Data/Entities/ProductCosting.cs, Services/ProductCostCalculator.cs and
-- ProductCostingController.
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID('dbo.CostMaterial', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CostMaterial (
        id           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CostMaterial PRIMARY KEY,
        Name         NVARCHAR(100)  NOT NULL,
        -- 0 = the raw material a product is made of, priced per CBM; 1 = an additive, priced per
        -- pack and dosed in kg per cube.
        Kind         TINYINT        NOT NULL,
        Price        DECIMAL(18,4)  NOT NULL,
        -- kg in the pack the price is for (25 kg bag, 1000 kg tonne). 1 for a per-CBM / per-cube price.
        PackKg       DECIMAL(18,3)  NOT NULL CONSTRAINT DF_CostMaterial_PackKg DEFAULT (1),
        UnitLabel    NVARCHAR(40)   NOT NULL,
        -- The workbook works potassium nitrate out as price per kg DIVIDED by kg per cube, where
        -- every other additive multiplies. Kept so the app agrees with the workbook to the penny.
        DoseDivides  BIT            NOT NULL CONSTRAINT DF_CostMaterial_DoseDivides DEFAULT (0),
        SortOrder    INT            NOT NULL CONSTRAINT DF_CostMaterial_SortOrder DEFAULT (0),
        DateDeleted  DATETIME       NULL
    );

    INSERT INTO dbo.CostMaterial (Name, Kind, Price, PackKg, UnitLabel, DoseDivides, SortOrder) VALUES
        (N'Raw Peat (inc. haulage)',     0, 22.00,   1,    N'per CBM',       0, 10),
        (N'Raw Bark (inc. haulage)',     0, 22.80,   1,    N'per CBM',       0, 20),
        (N'PG Mix (Standard)',           1, 24.30,   25,   N'per 25 kg bag', 0, 30),
        (N'Lime',                        1, 44.00,   1000, N'per tonne',     0, 40),
        (N'Control Release Fertiliser',  1, 56.85,   25,   N'per 25 kg bag', 0, 50),
        (N'TSP',                         1, 180.00,  500,  N'per 500 kg',    0, 60),
        (N'Potassium Nitrate',           1, 17.55,   25,   N'per 25 kg bag', 1, 70),
        (N'Wetting Agent',               1, 0.18,    1,    N'per cube',      0, 80);
END
GO
IF OBJECT_ID('dbo.CostRates', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CostRates (
        id               INT            NOT NULL CONSTRAINT PK_CostRates PRIMARY KEY,
        PalletCost       DECIMAL(18,4)  NOT NULL,
        HoodingCost      DECIMAL(18,4)  NOT NULL,
        LabourHours      DECIMAL(18,2)  NOT NULL,
        LabourOperators  DECIMAL(18,2)  NOT NULL,
        LabourRate       DECIMAL(18,4)  NOT NULL,
        CbmPerPallet     DECIMAL(18,3)  NOT NULL,
        -- Sterling for one euro: costs are in sterling, so a euro zone's profit needs it.
        EuroRate         DECIMAL(18,4)  NOT NULL
    );
    INSERT INTO dbo.CostRates (id, PalletCost, HoodingCost, LabourHours, LabourOperators, LabourRate, CbmPerPallet, EuroRate)
    VALUES (1, 4.00, 2.00, 2, 4, 12.00, 4.5, 0.85);
END
GO
IF OBJECT_ID('dbo.ProductCost', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ProductCost (
        id              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ProductCost PRIMARY KEY,
        ProductId       INT            NOT NULL CONSTRAINT FK_ProductCost_Product REFERENCES dbo.Product (id),
        BaseMaterialId  INT            NOT NULL CONSTRAINT FK_ProductCost_CostMaterial REFERENCES dbo.CostMaterial (id),
        -- The costing's own pack details: the workbook's, which are not always Product.Upp.
        BagsPerPallet   INT            NOT NULL,
        PalletsPerLoad  INT            NOT NULL,
        BagCost         DECIMAL(18,5)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_ProductCost_Product ON dbo.ProductCost (ProductId);
END
GO
IF OBJECT_ID('dbo.ProductCostMaterial', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ProductCostMaterial (
        id          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ProductCostMaterial PRIMARY KEY,
        ProductId   INT            NOT NULL CONSTRAINT FK_ProductCostMaterial_Product REFERENCES dbo.Product (id),
        MaterialId  INT            NOT NULL CONSTRAINT FK_ProductCostMaterial_CostMaterial REFERENCES dbo.CostMaterial (id),
        KgPerCube   DECIMAL(18,3)  NOT NULL CONSTRAINT DF_ProductCostMaterial_KgPerCube DEFAULT (0)
    );
    CREATE UNIQUE INDEX UX_ProductCostMaterial_Product_Material ON dbo.ProductCostMaterial (ProductId, MaterialId);

    -- The workbook's rows that are the same product AND bag size as an app product. The rest
    -- (potting composts and mini chip bark at another size, the PG Mix variants, 150L, the giant
    -- bales) are left to be set up on the screen.
    DECLARE @seed TABLE (Sku NVARCHAR(50), Size INT, Bpp INT, Ppl INT, Bark BIT, Bag DECIMAL(18,5), Lime DECIMAL(18,3), Kno3 DECIMAL(18,3));
    INSERT INTO @seed VALUES
        (N'EOR-1001-01', 10,  300, 24, 0, 0.12,    4.5, 0.75),
        (N'EOR-1001-02', 20,  175, 24, 0, 0.14,    4.5, 0.75),
        (N'EOR-1001-03', 40,  100, 26, 0, 0.144,   4.5, 0.75),
        (N'EOR-1001-04', 50,  80,  24, 0, 0.144,   4.5, 0.75),
        (N'EOR-1001-06', 60,  80,  24, 0, 0.178,   4.5, 0.75),
        (N'EOR-1001-07', 75,  57,  26, 0, 0.242,   4.5, 0.75),
        (N'EOR-1001-08', 100, 45,  24, 0, 0.378,   4.5, 0.75),
        (N'EOR-1001-10', 40,  100, 26, 0, 0.134,   4.5, 0.75),
        (N'EOR-1001-17', 60,  70,  24, 0, 0.179,   4.5, 0.75),
        (N'EOR-1001-18', 100, 45,  24, 0, 0.378,   0,   0),
        (N'EOR-1001-19', 75,  51,  26, 1, 0.22219, 0,   0),
        (N'EOR-1001-22', 60,  70,  24, 1, 0.157,   0,   0),
        (N'EOR-1001-23', 36,  100, 26, 0, 0.13,    4.5, 0.75),
        (N'EOR-1001-24', 25,  70,  26, 0, 0.136,   0,   0),
        (N'EOR-1001-26', 40,  70,  24, 0, 0.118,   0,   0);

    DECLARE @peat INT = (SELECT id FROM dbo.CostMaterial WHERE Name = N'Raw Peat (inc. haulage)');
    DECLARE @bark INT = (SELECT id FROM dbo.CostMaterial WHERE Name = N'Raw Bark (inc. haulage)');

    INSERT INTO dbo.ProductCost (ProductId, BaseMaterialId, BagsPerPallet, PalletsPerLoad, BagCost)
    SELECT p.id, CASE WHEN s.Bark = 1 THEN @bark ELSE @peat END, s.Bpp, s.Ppl, s.Bag
    FROM @seed s
    JOIN dbo.Product p ON LTRIM(RTRIM(p.SkuCode)) = s.Sku AND p.Size = s.Size AND p.DateDeleted IS NULL
    WHERE NOT EXISTS (SELECT 1 FROM dbo.ProductCost c WHERE c.ProductId = p.id);

    -- Every additive gets a row for every costed product, 0 where it is not in the recipe, so a
    -- later change to one is an update the audit trail records.
    INSERT INTO dbo.ProductCostMaterial (ProductId, MaterialId, KgPerCube)
    SELECT c.ProductId, m.id,
           CASE m.Name
               WHEN N'Lime' THEN s.Lime
               WHEN N'TSP' THEN 1.5
               WHEN N'Potassium Nitrate' THEN s.Kno3
               WHEN N'Wetting Agent' THEN 1
               ELSE 0
           END
    FROM dbo.ProductCost c
    JOIN dbo.Product p ON p.id = c.ProductId
    JOIN @seed s ON s.Sku = LTRIM(RTRIM(p.SkuCode)) AND s.Size = p.Size
    CROSS JOIN dbo.CostMaterial m
    WHERE m.Kind = 1;
END
GO
