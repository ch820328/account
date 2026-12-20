import { describe, it, expect } from "vitest";
import { classifyTaiwanMerchant, guessCategoryFromMerchant, DEFAULT_CATEGORIES } from "./categories";

describe("Taiwan Merchant Categorization Engine", () => {
  const mockCategories = [
    { id: "cat-food-dineout", name: "外食", parentId: "cat-food" },
    { id: "cat-food-grocery", name: "食材", parentId: "cat-food" },
    { id: "cat-food-drink", name: "飲料", parentId: "cat-food" },
    { id: "cat-home-util", name: "水電瓦斯", parentId: "cat-home" },
    { id: "cat-home-telecom", name: "網路電信", parentId: "cat-home" },
    { id: "cat-trans-rail", name: "大眾運輸", parentId: "cat-trans" },
    { id: "cat-trans-fuel", name: "加油", parentId: "cat-trans" },
    { id: "cat-trans-taxi", name: "計程車", parentId: "cat-trans" },
    { id: "cat-fun-sub", name: "數位訂閱", parentId: "cat-fun" },
    { id: "cat-fun-ent", name: "休閒娛樂", parentId: "cat-fun" },
    { id: "cat-cloth-goods", name: "生活用品", parentId: "cat-cloth" },
    { id: "cat-other-tax", name: "所得稅", parentId: "cat-other" },
  ];

  it("classifies dining, fast food and food deliveries", () => {
    expect(guessCategoryFromMerchant("麥當勞台北館前店", mockCategories)).toBe("cat-food-dineout");
    expect(guessCategoryFromMerchant("Uber Eats 台灣", mockCategories)).toBe("cat-food-dineout");
    expect(guessCategoryFromMerchant("八方雲集 鍋貼水餃專賣", mockCategories)).toBe("cat-food-dineout");
  });

  it("classifies beverage and coffee chains", () => {
    expect(guessCategoryFromMerchant("星巴克重慶門市", mockCategories)).toBe("cat-food-drink");
    expect(guessCategoryFromMerchant("50嵐 延吉店", mockCategories)).toBe("cat-food-drink");
    expect(guessCategoryFromMerchant("麻古茶坊", mockCategories)).toBe("cat-food-drink");
  });

  it("classifies supermarkets and groceries", () => {
    expect(guessCategoryFromMerchant("全聯實業股份有限公司", mockCategories)).toBe("cat-food-grocery");
    expect(guessCategoryFromMerchant("好市多 COSTCO 中和店", mockCategories)).toBe("cat-food-grocery");
    expect(guessCategoryFromMerchant("家樂福便利購", mockCategories)).toBe("cat-food-grocery");
  });

  it("classifies transportation, rail, taxi and fuel", () => {
    expect(guessCategoryFromMerchant("台灣高鐵 網路訂票", mockCategories)).toBe("cat-trans-rail");
    expect(guessCategoryFromMerchant("UBER TRIP HELP.UBER.COM", mockCategories)).toBe("cat-trans-taxi");
    expect(guessCategoryFromMerchant("台灣中油 直營加油站", mockCategories)).toBe("cat-trans-fuel");
    expect(guessCategoryFromMerchant("台塑石化 加油", mockCategories)).toBe("cat-trans-fuel");
  });

  it("classifies utility bills and telecommunications", () => {
    expect(guessCategoryFromMerchant("台灣電力公司 電費代繳", mockCategories)).toBe("cat-home-util");
    expect(guessCategoryFromMerchant("台北自來水事業處", mockCategories)).toBe("cat-home-util");
    expect(guessCategoryFromMerchant("中華電信 寬頻上網費", mockCategories)).toBe("cat-home-telecom");
  });

  it("classifies tech and digital subscriptions", () => {
    expect(guessCategoryFromMerchant("YouTubePremium.com", mockCategories)).toBe("cat-fun-sub");
    expect(guessCategoryFromMerchant("NETFLIX.COM", mockCategories)).toBe("cat-fun-sub");
    expect(guessCategoryFromMerchant("OPENAI *CHATGPT SUBSCRIPTION", mockCategories)).toBe("cat-fun-sub");
    expect(guessCategoryFromMerchant("GITHUB INC", mockCategories)).toBe("cat-fun-sub");
  });

  it("classifies hardware stores and gaming purchases under 休閒娛樂 rather than 數位訂閱", () => {
    expect(guessCategoryFromMerchant("Google Store             London       GB (9441)", mockCategories)).toBe("cat-fun-ent");
    expect(guessCategoryFromMerchant("GOOGLE*GOOGLE STORE      LONDON       GB (9441)", mockCategories)).toBe("cat-fun-ent");
    expect(guessCategoryFromMerchant("Nintendo CA1753417933 (5842)", mockCategories)).toBe("cat-fun-ent");
  });

  it("handles full-width characters and normalized casing", () => {
    expect(guessCategoryFromMerchant("７－１１ 統一超商", mockCategories)).toBe("cat-food-dineout");
    expect(guessCategoryFromMerchant("Ｕｂｅｒ Ｅａｔｓ", mockCategories)).toBe("cat-food-dineout");
  });

  it("returns null for unrecognized merchants with no category mentions", () => {
    expect(guessCategoryFromMerchant("ABC XYZ 12345 RANDOM MERCHANT", mockCategories)).toBeNull();
  });

  it("classifies income tax vs other taxes/fees under 🧾 稅費 without colliding with other roots", () => {
    const taxTree = [
      { id: "root-tax", name: "🧾 稅費", parentId: null },
      { id: "sub-income-tax", name: "所得稅", parentId: "root-tax" },
      { id: "sub-other-tax", name: "其他", parentId: "root-tax" },
      { id: "root-allowance", name: "👛 零用金", parentId: null },
    ];
    expect(guessCategoryFromMerchant("115年綜合所得稅", taxTree)).toBe("sub-income-tax");
    expect(guessCategoryFromMerchant("國外交易手續費 (5842)", taxTree)).toBe("sub-other-tax");
    expect(guessCategoryFromMerchant("地價稅", taxTree)).toBe("sub-other-tax");
  });
});
