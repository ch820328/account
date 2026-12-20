/** Sensible starter categories created for each new user. */
export interface DefaultCategory {
  name: string;
  kind: "income" | "expense";
  children?: string[];
}

export const DEFAULT_CATEGORIES: DefaultCategory[] = [
  // Income — salary is a parent with composition sub-items.
  { name: "💼 薪資與獎金", kind: "income", children: ["底薪", "獎金", "年終"] },
  { name: "📈 投資與股票", kind: "income", children: ["GSU", "股利利息"] },
  { name: "🎁 其他收入", kind: "income", children: ["紅包禮金", "退款變賣"] },

  // Expense — the 6 classical pillars + dedicated core pillars
  { name: "🍱 食", kind: "expense", children: ["外食", "食材", "飲料", "點心咖啡"] },
  { name: "👕 衣", kind: "expense", children: ["服飾", "生活用品", "美妝保養"] },
  { name: "🏠 住", kind: "expense", children: ["水電瓦斯", "網路電信", "管理費", "家具家電", "修繕"] },
  { name: "🚗 行", kind: "expense", children: ["大眾運輸", "加油", "停車", "計程車", "維修保養"] },
  { name: "📚 育", kind: "expense", children: ["學費", "書籍", "課程", "玩具"] },
  { name: "🎮 樂", kind: "expense", children: ["數位訂閱", "旅遊", "休閒娛樂"] },
  { name: "💝 家庭扶養", kind: "expense", children: ["孝親", "老婆生活費", "小孩生活費", "媽媽晚餐錢"] },
  { name: "🏥 醫療保險", kind: "expense", children: ["醫療", "保險"] },
  { name: "🏦 貸款", kind: "expense", children: ["房貸支出"] },
  { name: "🧾 稅費", kind: "expense", children: ["所得稅", "其他"] },
  { name: "👛 零用金", kind: "expense", children: ["禮金"] },
];

export interface MerchantClassificationRule {
  /** Keywords to match in merchant name or transaction note */
  keywords: string[];
  /** Preferred category names in priority order */
  targetCategories: string[];
  /** Primary category name tag */
  categoryName: string;
}

/**
 * Taiwan Merchant Knowledge Base:
 * Consolidated rules covering major Taiwan retail chains, dining, transportation,
 * utilities, telecoms, tech subscriptions, ecommerce, and recurring household expenses.
 */
export const TAIWAN_MERCHANT_RULES: MerchantClassificationRule[] = [
  // 1. Food & Dining (外食 / 餐飲)
  {
    keywords: [
      "qburger", "滷味", "麥當勞", "肯德基", "摩斯", "mos burger", "漢堡王", "弘爺", "漢堡", "瓦城",
      "王品", "鼎泰豐", "八方雲集", "鍋貼", "水餃", "壽司郎", "爭鮮", "藏壽司", "壽司",
      "梁社漢", "鬍鬚張", "師園", "鹽酥雞", "鹹酥雞", "雞排", "排骨", "外食", "便當", "火鍋",
      "鍋太爽", "荖子鍋", "拉麵", "牛肉麵", "燒肉", "原燒", "牛排", "義大利麵", "披薩", "必勝客", "達美樂",
      "subway", "foodpanda", "ubereats", "uber eats", "優食台灣", "早餐", "早點", "晨食", "麥味登", "早午餐",
      "午餐", "晚餐", "宵夜", "美食", "炸烤", "當歸鴨"
    ],
    targetCategories: ["外食", "飲食", "餐飲生活", "餐飲", "食"],
    categoryName: "外食",
  },
  // 2. Drinks & Coffee (手搖飲 / 咖啡)
  {
    keywords: [
      "50嵐", "五十嵐", "麻古", "清心", "可不可", "一芳", "迷客夏", "龜記", "萬波",
      "烏弄", "青山", "星巴克", "starbucks", "路易莎", "louisa", "cama", "黑松", "手搖", "飲料",
      "咖啡", "茶湯會", "得正", "五桐號", "約翰紅茶", "點心", "蛋糕"
    ],
    targetCategories: ["飲料", "點心咖啡", "外食", "食"],
    categoryName: "飲料",
  },
  // 3. Supermarkets & Groceries (超市 / 食品食材)
  {
    keywords: [
      "全聯", "家樂福", "好市多", "costco", "愛買", "大潤發", "美廉社", "聖德科斯",
      "棉花田", "楓康", "菜市場", "肉品", "生鮮", "生鮮超市", "裕毛屋", "mia c'bon", "lopia"
    ],
    targetCategories: ["食材", "食品雜貨", "食", "生活用品"],
    categoryName: "食材",
  },
  // 4. Convenience Stores (超商)
  {
    keywords: [
      "7-11", "7-eleven", "統一超商", "全家", "全家便利", "familymart", "family mart",
      "萊爾富", "hilife", "hi-life", "ok超商", "ok便利", "便利商店"
    ],
    targetCategories: ["外食", "飲料", "餐飲生活", "生活用品", "食"],
    categoryName: "外食",
  },
  // 5. Digital Subscriptions & Memberships (數位訂閱 / 會員 / 雲端軟體)
  {
    keywords: [
      "youtubepremium", "youtube premium", "netflix", "spotify", "disney", "disney+",
      "apple.com/bill", "icloud", "itunes", "google storage", "google one", "digitalocean", "cloudflare",
      "chatgpt", "openai", "claude", "anthropic", "github", "cursor", "adobe", "jetbrains",
      "midjourney", "notion",
      "costco 會員", "會員費", "年費", "健身工廠", "world gym", "會員"
    ],
    targetCategories: ["數位訂閱", "軟體", "休閒娛樂", "樂"],
    categoryName: "數位訂閱",
  },
  // 7. Transportation & Rails (大眾運輸)
  {
    keywords: [
      "高鐵", "台灣高鐵", "台鐵", "台灣鐵路", "捷運", "台北捷運", "高雄捷運", "台中捷運",
      "悠遊卡", "一卡通", "icash", "客運", "國光客運", "統聯客運", "公車"
    ],
    targetCategories: ["大眾運輸", "交通", "行"],
    categoryName: "大眾運輸",
  },
  // 8. Taxis & Ride Hailing (計程車 / 共乘)
  {
    keywords: ["優步", "uber", "taxi", "台灣大車隊", "55688", "大都會", "line go", "yoxi", "計程車", "車隊"],
    targetCategories: ["計程車", "大眾運輸", "交通", "行"],
    categoryName: "計程車",
  },
  // 9a. Parking (停車)
  {
    keywords: [
      "停車", "停車場", "嘟嘟房", "城市車旅", "車麻吉", "停車大聲公", "正好停", "萬應科技", "etag", "遠通電收"
    ],
    targetCategories: ["停車", "加油", "交通", "行"],
    categoryName: "停車",
  },
  // 9b. Fuel & Vehicle Maintenance (加油 / 車輛維護)
  {
    keywords: [
      "中油", "台灣中油", "台塑", "台塑石化", "全國加油", "加油站", "加油", "汽油", "柴油",
      "維修保養", "洗車", "保養廠"
    ],
    targetCategories: ["加油", "停車", "維修保養", "交通", "行"],
    categoryName: "加油",
  },
  // 10. Utilities (水電瓦斯)
  {
    keywords: ["自來水", "台北自來水", "台灣自來水", "台電", "台灣電力", "天然氣", "大台北瓦斯", "欣欣天然氣", "瓦斯", "水費", "電費"],
    targetCategories: ["水電瓦斯", "住"],
    categoryName: "水電瓦斯",
  },
  // 11. Telecom & Broadband (網路電信)
  {
    keywords: ["寬頻", "中華電信", "台灣大哥大", "遠傳", "遠傳電信", "今網寬頻", "中嘉寬頻", "凱擘大寬頻", "光世代", "電話費", "網路費"],
    targetCategories: ["網路電信", "住"],
    categoryName: "網路電信",
  },
  // 12. Furniture & Electronics (家具家電)
  {
    keywords: ["阿奇立克", "全國電子", "燦坤", "集雅社", "家電", "家具", "ikea", "宜家家居", "特力屋", "特力集團", "宜得利", "木匠先生"],
    targetCategories: ["家具家電", "修繕", "生活用品", "住"],
    categoryName: "家具家電",
  },
  // 13. Daily Goods & Ecommerce (生活用品 / 網購 / 藥妝)
  {
    keywords: [
      "coupang", "酷澎", "momo", "富邦媒體", "蝦皮", "shopee", "pchome", "露天",
      "統康生活", "屈臣氏", "康是美", "寶雅", "無印良品", "muji", "隆洲實業", "生活工場", "大創",
      "驚安殿堂", "唐吉訶德"
    ],
    targetCategories: ["生活用品", "日常用品", "美妝保養", "衣"],
    categoryName: "生活用品",
  },
  // 14. Apparel (服飾)
  {
    keywords: ["uniqlo", "優衣庫", "gu", "net", "lativ", "zara", "h&m", "鞋全家福", "中紡", "服飾", "衣服", "鞋子"],
    targetCategories: ["服飾", "衣"],
    categoryName: "服飾",
  },
  // 15a. Income Tax (所得稅)
  {
    keywords: ["綜所稅", "所得稅"],
    targetCategories: ["所得稅", "稅費"],
    categoryName: "所得稅",
  },
  // 15b. Other Taxes & Fees (稅費 · 其他 / 手續費)
  {
    keywords: [
      "國外交易手續費", "手續費", "跨行手續費", "牌照稅", "房屋稅",
      "地價稅", "燃料費", "營業稅", "罰單", "規費"
    ],
    targetCategories: ["稅費·其他", "稅費", "所得稅", "稅金"],
    categoryName: "稅費",
  },
  // 16. Healthcare & Pharmacy (醫療保健)
  {
    keywords: ["診所", "藥局", "藥妝", "家家藥", "醫院", "牙醫", "眼科", "健保", "醫藥", "體檢"],
    targetCategories: ["醫療", "醫療保險", "保險"],
    categoryName: "醫療",
  },
  // 17. Courses & Language Learning (課程 / 英文課 / 進修)
  {
    keywords: [
      "tappay_香港商驚", "香港商驚嘆號", "amazingtalker", "toeic", "多益",
      "cambly", "nativecamp", "preply", "英文課", "英語", "udemy", "coursera", "hahow", "課程", "補習"
    ],
    targetCategories: ["課程", "學費", "育"],
    categoryName: "課程",
  },
  // 18. Books & Education (書籍進修)
  {
    keywords: ["博客來", "誠品", "金石堂", "三民書局", "文具", "書店", "書籍", "學費"],
    targetCategories: ["書籍", "學費", "課程", "育"],
    categoryName: "書籍",
  },
  // 18. Entertainment & Games (休閒娛樂)
  {
    keywords: [
      "go/massage", "idle obelisk", "dino dig", "webtoon", "overgeared", "google*overgeared",
      "eightyeightgam", "i wanna be", "google payment corp", "polnav", "91app-swag", "swag",
      "google store", "google*google store", "nintendo", "steam", "playstation", "xbox",
      "威秀", "國賓", "秀泰", "影城"
    ],
    targetCategories: ["休閒娛樂", "旅遊", "樂"],
    categoryName: "休閒娛樂",
  },
  // 19. Travel (旅遊)
  {
    keywords: ["飯店", "民宿", "klook", "kkday", "agoda", "booking.com", "機票", "旅遊"],
    targetCategories: ["旅遊", "休閒娛樂", "樂"],
    categoryName: "旅遊",
  },
];

/**
 * Classify a Taiwan merchant or transaction note into a category suggestion.
 */
export function classifyTaiwanMerchant(
  merchantOrNote: string
): { rule: MerchantClassificationRule; matchedKeyword: string } | null {
  if (!merchantOrNote) return null;
  const normalized = merchantOrNote.normalize("NFKC").toLowerCase().trim();

  for (const rule of TAIWAN_MERCHANT_RULES) {
    for (const kw of rule.keywords) {
      if (normalized.includes(kw.toLowerCase())) {
        return { rule, matchedKeyword: kw };
      }
    }
  }
  return null;
}

/**
 * Given raw text (merchant name, card note, or e-invoice seller) and a list of
 * user categories, intelligently resolve the best matching category ID.
 */
export function guessCategoryFromMerchant(
  rawText: string,
  userCategories: { id: string; name: string; parentId?: string | null }[]
): string | null {
  if (!rawText || !userCategories || userCategories.length === 0) return null;

  const classification = classifyTaiwanMerchant(rawText);
  if (!classification) {
    // Fallback: check if the raw text directly mentions any user category name
    const rawLower = rawText.normalize("NFKC").toLowerCase();
    for (const cat of userCategories) {
      const catClean = cat.name.replace(/^[^\p{L}\p{N}]+/u, "").trim().toLowerCase();
      if (catClean.length >= 2 && rawLower.includes(catClean)) {
        return cat.id;
      }
    }
    return null;
  }

  const { rule } = classification;

  const cleanName = (name: string) =>
    name.replace(/^[^\p{L}\p{N}]+/u, "").trim().toLowerCase();
  const byId = new Map(userCategories.map((c) => [c.id, c]));

  // 1. Try to find an exact or substring match in priority order of targetCategories
  for (const targetName of rule.targetCategories) {
    if (targetName.includes("·")) {
      const [parentTarget, childTarget] = targetName.split("·").map((s) => s.trim().toLowerCase());
      const scoped = userCategories.find((c) => {
        if (!c.parentId) return false;
        const parent = byId.get(c.parentId);
        return parent && cleanName(parent.name) === parentTarget && cleanName(c.name) === childTarget;
      });
      if (scoped) return scoped.id;
      continue;
    }

    const targetLower = targetName.toLowerCase();
    // First pass: exact clean name match (prefer child categories over root categories)
    const exactChild = userCategories.find((c) => c.parentId && cleanName(c.name) === targetLower);
    if (exactChild) return exactChild.id;
    const exact = userCategories.find((c) => cleanName(c.name) === targetLower);
    if (exact) return exact.id;

    // Second pass: category name includes target
    const partial = userCategories.find((c) => c.name.toLowerCase().includes(targetLower));
    if (partial) return partial.id;
  }

  return null;
}

