-- Lidl orders (Dispatch > Lidl): the office's "Lidl Haulage Spreadsheet" tracker, kept in the
-- system. A Lidl order is an ordinary DispatchOrder - it shows on Open Orders and is loaded,
-- picked and dispatched like any other - with one LidlOrder row beside it for what only Lidl
-- needs: the Sage invoice number, the delivery slot booked on Lidl's DC Transport Planner and
-- its TSM reference, what it is linked with, and whether the paperwork came back.
--
--   LidlDepot  the RDCs Lidl is delivered to, each tied to the customer + delivery address an
--              order to it is raised against, and the 4-digit supplier number its PO numbers
--              start with (2569 = Lidl Northern Ireland, 3641 = Lidl Ireland).
--   LidlLine   a repeat order line: one product, a full load of pallets, the depots it goes to.
--              Each is a sub-tab of the Lidl tab ("40L MPC", "60L Bark Chips").
--   LidlOrder  the tracker row, 1:1 with a DispatchOrder.
--
-- Run once against GbEvergreen. Idempotent. See Data/Entities/LidlOrder.cs and LidlController.
SET QUOTED_IDENTIFIER ON;
GO
IF OBJECT_ID('dbo.LidlDepot', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.LidlDepot (
        id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LidlDepot PRIMARY KEY,
        Code       NVARCHAR(10) NOT NULL,
        Name       NVARCHAR(60) NOT NULL,
        SupplierNo NVARCHAR(10) NOT NULL,
        CustomerId INT NOT NULL CONSTRAINT DF_LidlDepot_CustomerId DEFAULT (0),
        AddressId  INT NOT NULL CONSTRAINT DF_LidlDepot_AddressId DEFAULT (0),
        SortOrder  INT NOT NULL CONSTRAINT DF_LidlDepot_SortOrder DEFAULT (0)
    );

    -- The customer + address are looked up, not hard-coded: ids are not promised to match
    -- between databases. A depot whose address is not found is left at 0 and the Lidl tab's
    -- Setup says so.
    INSERT INTO dbo.LidlDepot (Code, Name, SupplierNo, CustomerId, AddressId, SortOrder)
    SELECT d.Code, d.Name, d.SupplierNo, ISNULL(c.id, 0), ISNULL(a.id, 0), d.SortOrder
    FROM (VALUES
        ('NUT', 'Nuttscorner', '2569', 'LID03',  '%NUTTS CORNER%', 1),
        ('NEW', 'Newbridge',   '3641', 'ZLID02', '%NEWBRIDGE%',    2),
        ('MUL', 'Mullingar',   '3641', 'ZLID02', '%MULLINGAR%',    3),
        ('CHA', 'Charleville', '3641', 'ZLID02', '%CHARLEVILLE%',  4)
    ) AS d (Code, Name, SupplierNo, CustomerCode, AddressLike, SortOrder)
    OUTER APPLY (SELECT TOP 1 id FROM dbo.CustomerSuppliers
                 WHERE Code = d.CustomerCode AND DateDeleted IS NULL ORDER BY id) c
    OUTER APPLY (SELECT TOP 1 id FROM dbo.CustomerSupplier_Address
                 WHERE CustomerSupplierId = c.id
                   AND ISNULL(Address1, '') + ' ' + ISNULL(Address2, '') + ' ' + ISNULL(Address3, '') LIKE d.AddressLike
                 ORDER BY id) a;
END
GO
IF OBJECT_ID('dbo.LidlLine', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.LidlLine (
        id            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LidlLine PRIMARY KEY,
        Name          NVARCHAR(60)  NOT NULL,
        ProductId     INT           NOT NULL CONSTRAINT DF_LidlLine_ProductId DEFAULT (0),
        LidlProductNo NVARCHAR(20)  NULL,
        Pallets       INT           NOT NULL CONSTRAINT DF_LidlLine_Pallets DEFAULT (30),
        -- The LidlDepot codes this line is delivered to, comma separated ("NUT,NEW").
        DepotCodes    NVARCHAR(100) NOT NULL CONSTRAINT DF_LidlLine_DepotCodes DEFAULT (''),
        SortOrder     INT           NOT NULL CONSTRAINT DF_LidlLine_SortOrder DEFAULT (0),
        DateDeleted   DATETIME      NULL
    );

    -- The two repeat lines of the 2026 spreadsheet. The product is whichever one the office
    -- picks in Setup; the 40L is guessed at (Lidl's own-brand 40L, 66 a pallet) and the bark
    -- is left for them to choose.
    INSERT INTO dbo.LidlLine (Name, ProductId, LidlProductNo, Pallets, DepotCodes, SortOrder)
    VALUES
        ('40L MPC',
         ISNULL((SELECT TOP 1 id FROM dbo.Product
                 WHERE Description = 'Grandiol MPC Peat Reduced' AND Size = 40 AND DateDeleted IS NULL ORDER BY id), 0),
         '146433', 30, 'NUT,NEW', 1),
        ('60L Bark Chips', 0, '20921247', 30, 'NUT,MUL', 2);
END
GO
IF OBJECT_ID('dbo.LidlOrder', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.LidlOrder (
        id                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LidlOrder PRIMARY KEY,
        DispatchOrderId   INT NOT NULL
            CONSTRAINT FK_LidlOrder_DispatchOrder REFERENCES dbo.DispatchOrder (id),
        LidlLineId        INT NOT NULL CONSTRAINT FK_LidlOrder_LidlLine REFERENCES dbo.LidlLine (id),
        LidlDepotId       INT NOT NULL CONSTRAINT FK_LidlOrder_LidlDepot REFERENCES dbo.LidlDepot (id),
        LidlProductNo     NVARCHAR(20) NULL,
        InvoiceNo         NVARCHAR(30) NULL,
        SlotDate          DATE         NULL,
        SlotTime          NVARCHAR(20) NULL,
        TsmReference      NVARCHAR(40) NULL,
        Linked            NVARCHAR(60) NULL,
        PaperworkReturned BIT          NOT NULL CONSTRAINT DF_LidlOrder_PaperworkReturned DEFAULT (0),
        CreatedById       INT          NOT NULL CONSTRAINT DF_LidlOrder_CreatedById DEFAULT (0),
        DateCreated       DATETIME     NOT NULL CONSTRAINT DF_LidlOrder_DateCreated DEFAULT (GETDATE())
    );
    CREATE UNIQUE INDEX UX_LidlOrder_DispatchOrder ON dbo.LidlOrder (DispatchOrderId);
    CREATE INDEX IX_LidlOrder_Line ON dbo.LidlOrder (LidlLineId);
END
GO
