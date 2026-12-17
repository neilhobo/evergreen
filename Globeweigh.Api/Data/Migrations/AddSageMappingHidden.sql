-- Products and whole categories the office has hidden from Admin > Sage Link > Products, to
-- keep the mapping list to what is actually sold. Hiding only tidies that list (a row can be
-- restored at any time); it changes nothing about the product itself or about exports.
-- Kind = 'Product' (RefId = Product.id) or 'Category' (RefId = the product category id).
-- Run once against GbEvergreen. Idempotent.

IF OBJECT_ID('dbo.SageMappingHidden', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.SageMappingHidden (
        id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SageMappingHidden PRIMARY KEY,
        Kind       NVARCHAR(10) NOT NULL,
        RefId      INT          NOT NULL,
        HiddenById INT          NULL,
        HiddenUtc  DATETIME     NOT NULL
    );
    CREATE UNIQUE INDEX UX_SageMappingHidden_Kind_Ref ON dbo.SageMappingHidden (Kind, RefId);
END
GO

-- The order the categories are listed in on that grid (the settings cog). A category with no
-- row comes after the ordered ones, alphabetically.
IF OBJECT_ID('dbo.SageMappingCategoryOrder', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.SageMappingCategoryOrder (
        CategoryId INT NOT NULL CONSTRAINT PK_SageMappingCategoryOrder PRIMARY KEY,
        SortOrder  INT NOT NULL
    );
END
GO
