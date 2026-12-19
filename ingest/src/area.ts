/**
 * 仕入れる地域。都道府県ごとに1つ。広げるときは、ここに足して ACTIVE_AREAS に入れるだけ。
 *
 * - iso：都道府県のコード（OpenStreetMap の境界 "ISO3166-2" で、県の外のものを除くのに使う）
 * - box：県がすっぽり入る四角。これを tile 度ごとの小さな四角に分けて、1つずつ間をあけて問い合わせる
 * - starts：ルートの出発地点の候補（駅）。座標は書かない。仕入れのときに Wikidata の駅の項目（座標つき）から取る
 *   （記憶で座標を書くと、間違いが入るため）。取った項目の日本語名が wikidataLabel と違えば、仕入れを止める
 */
export type StartPreset = {
  key: string;
  /** 画面に出す名前 */
  ja: string; en: string;
  /** まとまり（画面で、近い地域ごとに並べる） */
  group_ja: string; group_en: string;
  /** 駅の Wikidata の ID と、その日本語名（取り違えを防ぐための確かめ用） */
  wikidata: string; wikidataLabel: string;
};
export type Area = {
  name_ja: string; name_en: string;
  iso: string;
  box: { south: number; west: number; north: number; east: number };
  tile: number;
  starts: readonly StartPreset[];
};

const st = (key: string, ja: string, en: string, wikidata: string, group_ja: string, group_en: string): StartPreset =>
  ({ key, ja, en, group_ja, group_en, wikidata, wikidataLabel: ja.replace(/（.*）$/, "") });

export const AREAS = {
  kyoto: {
    name_ja: "京都府", name_en: "Kyoto Prefecture",
    iso: "JP-26",
    box: { south: 34.70, west: 134.85, north: 35.80, east: 136.06 },
    tile: 0.2,
    starts: [
      st("kyoto", "京都駅", "Kyoto Station", "Q801046", "京都市の中心", "Central Kyoto"),
      st("gionshijo", "祇園四条駅（京阪）", "Gion-Shijo Station (Keihan)", "Q2153263", "京都市の中心", "Central Kyoto"),
      st("kiyomizugojo", "清水五条駅（京阪）", "Kiyomizu-Gojo Station (Keihan)", "Q1111248", "京都市の中心", "Central Kyoto"),
      st("demachiyanagi", "出町柳駅", "Demachiyanagi Station", "Q2256123", "京都市の北", "Northern Kyoto City"),
      st("kitaoji", "北大路駅", "Kitaoji Station", "Q2176324", "京都市の北", "Northern Kyoto City"),
      st("saga_arashiyama", "嵯峨嵐山駅", "Saga-Arashiyama Station", "Q1044127", "嵐山・嵯峨野", "Arashiyama & Sagano"),
      st("inari", "稲荷駅（JR）", "Inari Station (JR)", "Q510674", "伏見", "Fushimi"),
      st("chushojima", "中書島駅", "Chushojima Station", "Q2093385", "伏見", "Fushimi"),
      st("uji", "宇治駅（京阪）", "Uji Station (Keihan)", "Q2218758", "宇治", "Uji"),
      st("kameoka", "亀岡駅", "Kameoka Station", "Q1043696", "京都府の中部・北部", "Central & northern Kyoto Pref."),
      st("fukuchiyama", "福知山駅", "Fukuchiyama Station", "Q1131673", "京都府の中部・北部", "Central & northern Kyoto Pref."),
      st("higashimaizuru", "東舞鶴駅", "Higashi-Maizuru Station", "Q5753681", "京都府の中部・北部", "Central & northern Kyoto Pref."),
      st("amanohashidate", "天橋立駅", "Amanohashidate Station", "Q4739922", "京都府の中部・北部", "Central & northern Kyoto Pref."),
    ],
  },
  // 関西（2026-12-19 に足した）。四角は Nominatim の府県の境界の範囲を、少し外側に丸めたもの
  osaka: {
    name_ja: "大阪府", name_en: "Osaka Prefecture",
    iso: "JP-27",
    box: { south: 34.27, west: 135.02, north: 35.06, east: 135.75 },
    tile: 0.2,
    starts: [
      st("osaka", "大阪駅", "Osaka Station", "Q801694", "大阪市", "Osaka City"),
      st("shin_osaka", "新大阪駅", "Shin-Osaka Station", "Q801438", "大阪市", "Osaka City"),
      st("namba", "難波駅（南海）", "Namba Station (Nankai)", "Q20079977", "大阪市", "Osaka City"),
      st("tennoji", "天王寺駅", "Tennoji Station", "Q1132328", "大阪市", "Osaka City"),
      st("osakajokoen", "大阪城公園駅", "Osakajo-koen Station", "Q1131304", "大阪市", "Osaka City"),
      st("takatsuki", "高槻駅", "Takatsuki Station", "Q1071995", "大阪府の北", "Northern Osaka Pref."),
      st("hirakatashi", "枚方市駅", "Hirakatashi Station", "Q1825125", "大阪府の北", "Northern Osaka Pref."),
      st("sakai", "堺駅（南海）", "Sakai Station (Nankai)", "Q7402765", "大阪府の南", "Southern Osaka Pref."),
      st("kishiwada", "岸和田駅", "Kishiwada Station", "Q6416611", "大阪府の南", "Southern Osaka Pref."),
    ],
  },
  hyogo: {
    name_ja: "兵庫県", name_en: "Hyogo Prefecture",
    iso: "JP-28",
    box: { south: 34.01, west: 134.25, north: 35.88, east: 135.47 },
    tile: 0.2,
    starts: [
      st("sannomiya", "三ノ宮駅", "Sannomiya Station", "Q14616729", "神戸・阪神", "Kobe & Hanshin"),
      st("kobe", "神戸駅", "Kobe Station", "Q1072984", "神戸・阪神", "Kobe & Hanshin"),
      st("nishinomiyakitaguchi", "西宮北口駅", "Nishinomiya-Kitaguchi Station", "Q7040671", "神戸・阪神", "Kobe & Hanshin"),
      st("arimaonsen", "有馬温泉駅", "Arima Onsen Station", "Q4790676", "神戸・阪神", "Kobe & Hanshin"),
      st("akashi", "明石駅", "Akashi Station", "Q1155118", "明石・姫路", "Akashi & Himeji"),
      st("himeji", "姫路駅", "Himeji Station", "Q119301", "明石・姫路", "Akashi & Himeji"),
      st("toyooka", "豊岡駅", "Toyooka Station", "Q871612", "但馬", "Tajima"),
      st("kinosakionsen", "城崎温泉駅", "Kinosaki Onsen Station", "Q1055689", "但馬", "Tajima"),
    ],
  },
  nara: {
    name_ja: "奈良県", name_en: "Nara Prefecture",
    iso: "JP-29",
    box: { south: 33.85, west: 135.53, north: 34.79, east: 136.23 },
    tile: 0.2,
    starts: [
      st("kintetsunara", "近鉄奈良駅", "Kintetsu-Nara Station", "Q6414371", "奈良市・天理", "Nara City & Tenri"),
      st("nara", "奈良駅", "Nara Station", "Q1150978", "奈良市・天理", "Nara City & Tenri"),
      st("tenri", "天理駅", "Tenri Station", "Q4188394", "奈良市・天理", "Nara City & Tenri"),
      st("horyuji", "法隆寺駅", "Horyuji Station", "Q856458", "斑鳩・飛鳥・桜井", "Ikaruga, Asuka & Sakurai"),
      st("kashiharajingumae", "橿原神宮前駅", "Kashiharajingu-mae Station", "Q6374283", "斑鳩・飛鳥・桜井", "Ikaruga, Asuka & Sakurai"),
      st("sakurai", "桜井駅", "Sakurai Station", "Q5361714", "斑鳩・飛鳥・桜井", "Ikaruga, Asuka & Sakurai"),
    ],
  },
  shiga: {
    name_ja: "滋賀県", name_en: "Shiga Prefecture",
    iso: "JP-25",
    box: { south: 34.79, west: 135.76, north: 35.71, east: 136.46 },
    tile: 0.2,
    starts: [
      st("otsu", "大津駅", "Otsu Station", "Q1042976", "大津・湖南", "Otsu & southern Lake Biwa"),
      st("hieizansakamoto", "比叡山坂本駅", "Hieizan-Sakamoto Station", "Q5367380", "大津・湖南", "Otsu & southern Lake Biwa"),
      st("ishiyama", "石山駅", "Ishiyama Station", "Q740087", "大津・湖南", "Otsu & southern Lake Biwa"),
      st("kusatsu", "草津駅", "Kusatsu Station", "Q775813", "大津・湖南", "Otsu & southern Lake Biwa"),
      st("omihachiman", "近江八幡駅", "Omi-Hachiman Station", "Q1042782", "湖東・湖北", "Eastern & northern Lake Biwa"),
      st("hikone", "彦根駅", "Hikone Station", "Q1131151", "湖東・湖北", "Eastern & northern Lake Biwa"),
      st("nagahama", "長浜駅", "Nagahama Station", "Q1037083", "湖東・湖北", "Eastern & northern Lake Biwa"),
    ],
  },
  wakayama: {
    name_ja: "和歌山県", name_en: "Wakayama Prefecture",
    iso: "JP-30",
    box: { south: 33.23, west: 134.88, north: 34.40, east: 136.33 },
    tile: 0.2,
    starts: [
      st("wakayama", "和歌山駅", "Wakayama Station", "Q1044107", "和歌山市・高野山", "Wakayama City & Koyasan"),
      st("wakayamashi", "和歌山市駅", "Wakayamashi Station", "Q3455721", "和歌山市・高野山", "Wakayama City & Koyasan"),
      st("koyasan", "高野山駅", "Koyasan Station", "Q6455335", "和歌山市・高野山", "Wakayama City & Koyasan"),
      st("kiitanabe", "紀伊田辺駅", "Kii-Tanabe Station", "Q2888653", "南紀", "Nanki"),
      st("shirahama", "白浜駅", "Shirahama Station", "Q2888561", "南紀", "Nanki"),
      st("kiikatsuura", "紀伊勝浦駅", "Kii-Katsuura Station", "Q2584999", "南紀", "Nanki"),
      st("shingu", "新宮駅", "Shingu Station", "Q5357415", "南紀", "Nanki"),
    ],
  },
  // 残りの都道府県（2026-12-19 に足した）。四角は Nominatim の境界の範囲。地図ファイル（--pbf）から取るので、四角は Overpass を使うときだけ使う。
  // 出発の駅は、県ごとに主な駅を2〜6か所（Wikidata の駅の項目で、名前と座標を確かめたもの）
  hokkaido: {
    name_ja: "北海道", name_en: "Hokkaido",
    iso: "JP-01",
    box: { south: 41.15, west: 139.06, north: 45.72, east: 145.92 },
    tile: 0.2,
    starts: [
      st("sapporo", "札幌駅", "Sapporo Station", "Q801404", "北海道", "Hokkaido"),
      st("otaru", "小樽駅", "Otaru Station", "Q1152093", "北海道", "Hokkaido"),
      st("hakodate", "函館駅", "Hakodate Station", "Q1151274", "北海道", "Hokkaido"),
      st("asahikawa", "旭川駅", "Asahikawa Station", "Q1073617", "北海道", "Hokkaido"),
      st("kushiro", "釧路駅", "Kushiro Station", "Q1073704", "北海道", "Hokkaido"),
      st("obihiro", "帯広駅", "Obihiro Station", "Q1073709", "北海道", "Hokkaido"),
    ],
  },
  aomori: {
    name_ja: "青森県", name_en: "Aomori Prefecture",
    iso: "JP-02",
    box: { south: 40.21, west: 139.23, north: 41.61, east: 141.91 },
    tile: 0.2,
    starts: [
      st("aomori", "青森駅", "Aomori Station", "Q59516", "青森県", "Aomori Prefecture"),
      st("hirosaki", "弘前駅", "Hirosaki Station", "Q5770722", "青森県", "Aomori Prefecture"),
      st("hachinohe", "八戸駅", "Hachinohe Station", "Q800866", "青森県", "Aomori Prefecture"),
    ],
  },
  iwate: {
    name_ja: "岩手県", name_en: "Iwate Prefecture",
    iso: "JP-03",
    box: { south: 38.74, west: 140.65, north: 40.57, east: 142.34 },
    tile: 0.2,
    starts: [
      st("morioka", "盛岡駅", "Morioka Station", "Q785390", "岩手県", "Iwate Prefecture"),
      st("hiraizumi", "平泉駅", "Hiraizumi Station", "Q899369", "岩手県", "Iwate Prefecture"),
      st("ichinoseki", "一ノ関駅", "Ichinoseki Station", "Q800946", "岩手県", "Iwate Prefecture"),
    ],
  },
  miyagi: {
    name_ja: "宮城県", name_en: "Miyagi Prefecture",
    iso: "JP-04",
    box: { south: 37.77, west: 140.27, north: 39.01, east: 142.06 },
    tile: 0.2,
    starts: [
      st("sendai", "仙台駅", "Sendai Station", "Q801429", "宮城県", "Miyagi Prefecture"),
      st("matsushima_kaigan", "松島海岸駅", "Matsushima-Kaigan Station", "Q6788203", "宮城県", "Miyagi Prefecture"),
      st("ishinomaki", "石巻駅", "Ishinomaki Station", "Q11586500", "宮城県", "Miyagi Prefecture"),
    ],
  },
  akita: {
    name_ja: "秋田県", name_en: "Akita Prefecture",
    iso: "JP-05",
    box: { south: 38.87, west: 139.34, north: 40.52, east: 141.00 },
    tile: 0.2,
    starts: [
      st("akita", "秋田駅", "Akita Station", "Q1316396", "秋田県", "Akita Prefecture"),
      st("kakunodate", "角館駅", "Kakunodate Station", "Q1137025", "秋田県", "Akita Prefecture"),
    ],
  },
  yamagata: {
    name_ja: "山形県", name_en: "Yamagata Prefecture",
    iso: "JP-06",
    box: { south: 37.73, west: 139.13, north: 39.60, east: 140.65 },
    tile: 0.2,
    starts: [
      st("yamagata", "山形駅", "Yamagata Station", "Q1135793", "山形県", "Yamagata Prefecture"),
      st("yamadera", "山寺駅", "Yamadera Station", "Q8047609", "山形県", "Yamagata Prefecture"),
      st("yonezawa", "米沢駅", "Yonezawa Station", "Q1137040", "山形県", "Yamagata Prefecture"),
      st("tsuruoka", "鶴岡駅", "Tsuruoka Station", "Q7850300", "山形県", "Yamagata Prefecture"),
    ],
  },
  fukushima: {
    name_ja: "福島県", name_en: "Fukushima Prefecture",
    iso: "JP-07",
    box: { south: 36.74, west: 139.16, north: 37.99, east: 141.44 },
    tile: 0.2,
    starts: [
      st("fukushima", "福島駅", "Fukushima Station", "Q800799", "福島県", "Fukushima Prefecture"),
      st("aizu_wakamatsu", "会津若松駅", "Aizu-Wakamatsu Station", "Q4699462", "福島県", "Fukushima Prefecture"),
      st("koriyama", "郡山駅", "Koriyama Station", "Q385879", "福島県", "Fukushima Prefecture"),
      st("iwaki", "いわき駅", "Iwaki Station", "Q5353428", "福島県", "Fukushima Prefecture"),
    ],
  },
  ibaraki: {
    name_ja: "茨城県", name_en: "Ibaraki Prefecture",
    iso: "JP-08",
    box: { south: 35.73, west: 139.68, north: 36.95, east: 141.04 },
    tile: 0.2,
    starts: [
      st("mito", "水戸駅", "Mito Station", "Q909499", "茨城県", "Ibaraki Prefecture"),
      st("kashima_jingu", "鹿島神宮駅", "Kashima-Jingu Station", "Q5359650", "茨城県", "Ibaraki Prefecture"),
      st("tsukuba", "つくば駅", "Tsukuba Station", "Q1069714", "茨城県", "Ibaraki Prefecture"),
    ],
  },
  tochigi: {
    name_ja: "栃木県", name_en: "Tochigi Prefecture",
    iso: "JP-09",
    box: { south: 36.19, west: 139.32, north: 37.16, east: 140.30 },
    tile: 0.2,
    starts: [
      st("utsunomiya", "宇都宮駅", "Utsunomiya Station", "Q801549", "栃木県", "Tochigi Prefecture"),
      st("tobu_nikko", "東武日光駅", "Tobu Nikko Station", "Q7862640", "栃木県", "Tochigi Prefecture"),
      st("ashikaga", "足利駅", "Ashikaga Station", "Q1004362", "栃木県", "Tochigi Prefecture"),
    ],
  },
  gunma: {
    name_ja: "群馬県", name_en: "Gunma Prefecture",
    iso: "JP-10",
    box: { south: 35.98, west: 138.39, north: 37.06, east: 139.67 },
    tile: 0.2,
    starts: [
      st("takasaki", "高崎駅", "Takasaki Station", "Q801505", "群馬県", "Gunma Prefecture"),
      st("maebashi", "前橋駅", "Maebashi Station", "Q1062416", "群馬県", "Gunma Prefecture"),
      st("joshu_tomioka", "上州富岡駅", "Joshu-Tomioka Station", "Q11358973", "群馬県", "Gunma Prefecture"),
    ],
  },
  saitama: {
    name_ja: "埼玉県", name_en: "Saitama Prefecture",
    iso: "JP-11",
    box: { south: 35.75, west: 138.71, north: 36.29, east: 139.91 },
    tile: 0.2,
    starts: [
      st("omiya", "大宮駅", "Omiya Station", "Q801692", "埼玉県", "Saitama Prefecture"),
      st("kawagoe", "川越駅", "Kawagoe Station", "Q800995", "埼玉県", "Saitama Prefecture"),
      st("chichibu", "秩父駅", "Chichibu Station", "Q5096049", "埼玉県", "Saitama Prefecture"),
    ],
  },
  chiba: {
    name_ja: "千葉県", name_en: "Chiba Prefecture",
    iso: "JP-12",
    box: { south: 34.61, west: 139.51, north: 36.11, east: 141.13 },
    tile: 0.2,
    starts: [
      st("chiba", "千葉駅", "Chiba Station", "Q800625", "千葉県", "Chiba Prefecture"),
      st("narita", "成田駅", "Narita Station", "Q845243", "千葉県", "Chiba Prefecture"),
      st("sawara", "佐原駅", "Sawara Station", "Q5359841", "千葉県", "Chiba Prefecture"),
      st("tateyama", "館山駅", "Tateyama Station", "Q553883", "千葉県", "Chiba Prefecture"),
    ],
  },
  tokyo: {
    name_ja: "東京都", name_en: "Tokyo",
    iso: "JP-13",
    box: { south: 20.21, west: 135.85, north: 35.90, east: 154.21 },
    tile: 0.2,
    starts: [
      st("tokyo", "東京駅", "Tokyo Station", "Q283196", "東京都", "Tokyo"),
      st("ueno", "上野駅", "Ueno Station", "Q801551", "東京都", "Tokyo"),
      st("shinjuku", "新宿駅", "Shinjuku Station", "Q801447", "東京都", "Tokyo"),
      st("shibuya", "渋谷駅", "Shibuya Station", "Q428811", "東京都", "Tokyo"),
      st("asakusa", "浅草駅", "Asakusa Station", "Q800405", "東京都", "Tokyo"),
      st("takaosanguchi", "高尾山口駅", "Takaosanguchi Station", "Q4450115", "東京都", "Tokyo"),
    ],
  },
  kanagawa: {
    name_ja: "神奈川県", name_en: "Kanagawa Prefecture",
    iso: "JP-14",
    box: { south: 34.95, west: 138.91, north: 35.68, east: 139.86 },
    tile: 0.2,
    starts: [
      st("yokohama", "横浜駅", "Yokohama Station", "Q801658", "神奈川県", "Kanagawa Prefecture"),
      st("kamakura", "鎌倉駅", "Kamakura Station", "Q932895", "神奈川県", "Kanagawa Prefecture"),
      st("hakone_yumoto", "箱根湯本駅", "Hakone-Yumoto Station", "Q2593075", "神奈川県", "Kanagawa Prefecture"),
      st("odawara", "小田原駅", "Odawara Station", "Q801290", "神奈川県", "Kanagawa Prefecture"),
    ],
  },
  niigata: {
    name_ja: "新潟県", name_en: "Niigata Prefecture",
    iso: "JP-15",
    box: { south: 36.73, west: 137.53, north: 38.90, east: 139.90 },
    tile: 0.2,
    starts: [
      st("niigata", "新潟駅", "Niigata Station", "Q701753", "新潟県", "Niigata Prefecture"),
      st("nagaoka", "長岡駅", "Nagaoka Station", "Q1138252", "新潟県", "Niigata Prefecture"),
      st("naoetsu", "直江津駅", "Naoetsu Station", "Q130065", "新潟県", "Niigata Prefecture"),
    ],
  },
  toyama: {
    name_ja: "富山県", name_en: "Toyama Prefecture",
    iso: "JP-16",
    box: { south: 36.27, west: 136.76, north: 37.26, east: 137.77 },
    tile: 0.2,
    starts: [
      st("toyama", "富山駅", "Toyama Station", "Q1053070", "富山県", "Toyama Prefecture"),
      st("takaoka", "高岡駅", "Takaoka Station", "Q871547", "富山県", "Toyama Prefecture"),
    ],
  },
  ishikawa: {
    name_ja: "石川県", name_en: "Ishikawa Prefecture",
    iso: "JP-17",
    box: { south: 36.06, west: 136.08, north: 38.14, east: 137.87 },
    tile: 0.2,
    starts: [
      st("kanazawa", "金沢駅", "Kanazawa Station", "Q1136378", "石川県", "Ishikawa Prefecture"),
      st("nanao", "七尾駅", "Nanao Station", "Q6962435", "石川県", "Ishikawa Prefecture"),
      st("kagaonsen", "加賀温泉駅", "Kagaonsen Station", "Q5359613", "石川県", "Ishikawa Prefecture"),
    ],
  },
  fukui: {
    name_ja: "福井県", name_en: "Fukui Prefecture",
    iso: "JP-18",
    box: { south: 35.34, west: 135.44, north: 36.46, east: 136.84 },
    tile: 0.2,
    starts: [
      st("fukui", "福井駅", "Fukui Station", "Q867992", "福井県", "Fukui Prefecture"),
      st("tsuruga", "敦賀駅", "Tsuruga Station", "Q5364670", "福井県", "Fukui Prefecture"),
      st("eiheijiguchi", "永平寺口駅", "Eiheijiguchi Station", "Q5349181", "福井県", "Fukui Prefecture"),
    ],
  },
  yamanashi: {
    name_ja: "山梨県", name_en: "Yamanashi Prefecture",
    iso: "JP-19",
    box: { south: 35.16, west: 138.18, north: 35.98, east: 139.14 },
    tile: 0.2,
    starts: [
      st("kofu", "甲府駅", "Kofu Station", "Q1066072", "山梨県", "Yamanashi Prefecture"),
      st("kawaguchiko", "河口湖駅", "Kawaguchiko Station", "Q6379504", "山梨県", "Yamanashi Prefecture"),
    ],
  },
  nagano: {
    name_ja: "長野県", name_en: "Nagano Prefecture",
    iso: "JP-20",
    box: { south: 35.19, west: 137.32, north: 37.04, east: 138.74 },
    tile: 0.2,
    starts: [
      st("nagano", "長野駅", "Nagano Station", "Q374916", "長野県", "Nagano Prefecture"),
      st("matsumoto", "松本駅", "Matsumoto Station", "Q843167", "長野県", "Nagano Prefecture"),
      st("ueda", "上田駅", "Ueda Station", "Q1071375", "長野県", "Nagano Prefecture"),
      st("karuizawa", "軽井沢駅", "Karuizawa Station", "Q1064215", "長野県", "Nagano Prefecture"),
    ],
  },
  gifu: {
    name_ja: "岐阜県", name_en: "Gifu Prefecture",
    iso: "JP-21",
    box: { south: 35.13, west: 136.27, north: 36.47, east: 137.66 },
    tile: 0.2,
    starts: [
      st("gifu", "岐阜駅", "Gifu Station", "Q1144885", "岐阜県", "Gifu Prefecture"),
      st("takayama", "高山駅", "Takayama Station", "Q874020", "岐阜県", "Gifu Prefecture"),
      st("ogaki", "大垣駅", "Ogaki Station", "Q871579", "岐阜県", "Gifu Prefecture"),
    ],
  },
  shizuoka: {
    name_ja: "静岡県", name_en: "Shizuoka Prefecture",
    iso: "JP-22",
    box: { south: 34.37, west: 137.47, north: 35.65, east: 139.43 },
    tile: 0.2,
    starts: [
      st("shizuoka", "静岡駅", "Shizuoka Station", "Q801440", "静岡県", "Shizuoka Prefecture"),
      st("hamamatsu", "浜松駅", "Hamamatsu Station", "Q603640", "静岡県", "Shizuoka Prefecture"),
      st("atami", "熱海駅", "Atami Station", "Q800412", "静岡県", "Shizuoka Prefecture"),
      st("mishima", "三島駅", "Mishima Station", "Q375061", "静岡県", "Shizuoka Prefecture"),
      st("shuzenji", "修善寺駅", "Shuzenji Station", "Q7505799", "静岡県", "Shizuoka Prefecture"),
    ],
  },
  aichi: {
    name_ja: "愛知県", name_en: "Aichi Prefecture",
    iso: "JP-23",
    box: { south: 34.27, west: 136.67, north: 35.43, east: 137.84 },
    tile: 0.2,
    starts: [
      st("nagoya", "名古屋駅", "Nagoya Station", "Q49381", "愛知県", "Aichi Prefecture"),
      st("jingu_mae", "神宮前駅（名鉄）", "Jingu-mae Station (Meitetsu)", "Q6202481", "愛知県", "Aichi Prefecture"),
      st("inuyama", "犬山駅", "Inuyama Station", "Q6059394", "愛知県", "Aichi Prefecture"),
      st("higashi_okazaki", "東岡崎駅", "Higashi-Okazaki Station", "Q5753801", "愛知県", "Aichi Prefecture"),
      st("toyohashi", "豊橋駅", "Toyohashi Station", "Q771465", "愛知県", "Aichi Prefecture"),
    ],
  },
  mie: {
    name_ja: "三重県", name_en: "Mie Prefecture",
    iso: "JP-24",
    box: { south: 33.61, west: 135.85, north: 35.26, east: 137.33 },
    tile: 0.2,
    starts: [
      st("iseshi", "伊勢市駅", "Iseshi Station", "Q6079748", "三重県", "Mie Prefecture"),
      st("toba", "鳥羽駅", "Toba Station", "Q7811445", "三重県", "Mie Prefecture"),
      st("tsu", "津駅", "Tsu Station", "Q869763", "三重県", "Mie Prefecture"),
      st("iga_ueno", "伊賀上野駅", "Iga-Ueno Station", "Q3701508", "三重県", "Mie Prefecture"),
    ],
  },
  tottori: {
    name_ja: "鳥取県", name_en: "Tottori Prefecture",
    iso: "JP-31",
    box: { south: 35.05, west: 133.13, north: 35.81, east: 134.52 },
    tile: 0.2,
    starts: [
      st("tottori", "鳥取駅", "Tottori Station", "Q858295", "鳥取県", "Tottori Prefecture"),
      st("yonago", "米子駅", "Yonago Station", "Q1139558", "鳥取県", "Tottori Prefecture"),
      st("kurayoshi", "倉吉駅", "Kurayoshi Station", "Q899254", "鳥取県", "Tottori Prefecture"),
    ],
  },
  shimane: {
    name_ja: "島根県", name_en: "Shimane Prefecture",
    iso: "JP-32",
    box: { south: 34.30, west: 131.46, north: 36.56, east: 133.64 },
    tile: 0.2,
    starts: [
      st("matsue", "松江駅", "Matsue Station", "Q1058652", "島根県", "Shimane Prefecture"),
      st("izumoshi", "出雲市駅", "Izumoshi Station", "Q860288", "島根県", "Shimane Prefecture"),
      st("izumo_taisha_mae", "出雲大社前駅", "Izumo Taisha-mae Station", "Q11240833", "島根県", "Shimane Prefecture"),
      st("tsuwano", "津和野駅", "Tsuwano Station", "Q7850356", "島根県", "Shimane Prefecture"),
    ],
  },
  okayama: {
    name_ja: "岡山県", name_en: "Okayama Prefecture",
    iso: "JP-33",
    box: { south: 34.25, west: 133.26, north: 35.36, east: 134.42 },
    tile: 0.2,
    starts: [
      st("okayama", "岡山駅", "Okayama Station", "Q801293", "岡山県", "Okayama Prefecture"),
      st("kurashiki", "倉敷駅", "Kurashiki Station", "Q844677", "岡山県", "Okayama Prefecture"),
      st("bitchu_takahashi", "備中高梁駅", "Bitchu-Takahashi Station", "Q4918796", "岡山県", "Okayama Prefecture"),
    ],
  },
  hiroshima: {
    name_ja: "広島県", name_en: "Hiroshima Prefecture",
    iso: "JP-34",
    box: { south: 34.00, west: 132.03, north: 35.11, east: 133.50 },
    tile: 0.2,
    starts: [
      st("hiroshima", "広島駅", "Hiroshima Station", "Q576459", "広島県", "Hiroshima Prefecture"),
      st("miyajimaguchi", "宮島口駅", "Miyajimaguchi Station", "Q875417", "広島県", "Hiroshima Prefecture"),
      st("onomichi", "尾道駅", "Onomichi Station", "Q861547", "広島県", "Hiroshima Prefecture"),
      st("fukuyama", "福山駅", "Fukuyama Station", "Q800797", "広島県", "Hiroshima Prefecture"),
    ],
  },
  yamaguchi: {
    name_ja: "山口県", name_en: "Yamaguchi Prefecture",
    iso: "JP-35",
    box: { south: 33.55, west: 130.39, north: 35.08, east: 132.52 },
    tile: 0.2,
    starts: [
      st("yamaguchi_yamaguchi", "山口駅", "Yamaguchi Station (Yamaguchi)", "Q8192374", "山口県", "Yamaguchi Prefecture"),
      st("shimonoseki", "下関駅", "Shimonoseki Station", "Q1130253", "山口県", "Yamaguchi Prefecture"),
      st("iwakuni", "岩国駅", "Iwakuni Station", "Q5358387", "山口県", "Yamaguchi Prefecture"),
      st("higashi_hagi", "東萩駅", "Higashi-Hagi Station", "Q5753531", "山口県", "Yamaguchi Prefecture"),
    ],
  },
  tokushima: {
    name_ja: "徳島県", name_en: "Tokushima Prefecture",
    iso: "JP-36",
    box: { south: 33.33, west: 133.66, north: 34.37, east: 134.99 },
    tile: 0.2,
    starts: [
      st("tokushima", "徳島駅", "Tokushima Station", "Q860775", "徳島県", "Tokushima Prefecture"),
      st("naruto", "鳴門駅", "Naruto Station", "Q6966484", "徳島県", "Tokushima Prefecture"),
    ],
  },
  kagawa: {
    name_ja: "香川県", name_en: "Kagawa Prefecture",
    iso: "JP-37",
    box: { south: 34.01, west: 133.35, north: 34.63, east: 134.60 },
    tile: 0.2,
    starts: [
      st("takamatsu", "高松駅", "Takamatsu Station", "Q860503", "香川県", "Kagawa Prefecture"),
      st("kotohira", "琴平駅", "Kotohira Station", "Q899906", "香川県", "Kagawa Prefecture"),
      st("marugame", "丸亀駅", "Marugame Station", "Q874116", "香川県", "Kagawa Prefecture"),
    ],
  },
  ehime: {
    name_ja: "愛媛県", name_en: "Ehime Prefecture",
    iso: "JP-38",
    box: { south: 32.78, west: 131.88, north: 34.33, east: 133.70 },
    tile: 0.2,
    starts: [
      st("matsuyama", "松山駅", "Matsuyama Station", "Q1058202", "愛媛県", "Ehime Prefecture"),
      st("dogo_onsen", "道後温泉駅", "Dogo Onsen Station", "Q11641715", "愛媛県", "Ehime Prefecture"),
      st("imabari", "今治駅", "Imabari Station", "Q875869", "愛媛県", "Ehime Prefecture"),
      st("uwajima", "宇和島駅", "Uwajima Station", "Q1057654", "愛媛県", "Ehime Prefecture"),
    ],
  },
  kochi: {
    name_ja: "高知県", name_en: "Kochi Prefecture",
    iso: "JP-39",
    box: { south: 32.38, west: 132.21, north: 33.89, east: 134.55 },
    tile: 0.2,
    starts: [
      st("kochi", "高知駅", "Kochi Station", "Q869293", "高知県", "Kochi Prefecture"),
    ],
  },
  fukuoka: {
    name_ja: "福岡県", name_en: "Fukuoka Prefecture",
    iso: "JP-40",
    box: { south: 32.93, west: 129.81, north: 34.65, east: 131.25 },
    tile: 0.2,
    starts: [
      st("hakata", "博多駅", "Hakata Station", "Q800875", "福岡県", "Fukuoka Prefecture"),
      st("nishitetsu_fukuoka_tenjin", "西鉄福岡（天神）駅", "Nishitetsu Fukuoka (Tenjin) Station", "Q901130", "福岡県", "Fukuoka Prefecture"),
      st("dazaifu", "太宰府駅", "Dazaifu Station", "Q5243657", "福岡県", "Fukuoka Prefecture"),
      st("kokura", "小倉駅", "Kokura Station", "Q801027", "福岡県", "Fukuoka Prefecture"),
      st("mojiko", "門司港駅", "Mojiko Station", "Q1051866", "福岡県", "Fukuoka Prefecture"),
      st("nishitetsu_yanagawa", "西鉄柳川駅", "Nishitetsu Yanagawa Station", "Q11629907", "福岡県", "Fukuoka Prefecture"),
    ],
  },
  saga: {
    name_ja: "佐賀県", name_en: "Saga Prefecture",
    iso: "JP-41",
    box: { south: 32.91, west: 129.64, north: 33.71, east: 130.55 },
    tile: 0.2,
    starts: [
      st("saga", "佐賀駅", "Saga Station", "Q1042665", "佐賀県", "Saga Prefecture"),
      st("karatsu", "唐津駅", "Karatsu Station", "Q852147", "佐賀県", "Saga Prefecture"),
      st("takeo_onsen", "武雄温泉駅", "Takeo-Onsen Station", "Q2105971", "佐賀県", "Saga Prefecture"),
    ],
  },
  nagasaki: {
    name_ja: "長崎県", name_en: "Nagasaki Prefecture",
    iso: "JP-42",
    box: { south: 31.78, west: 127.86, north: 34.90, east: 130.49 },
    tile: 0.2,
    starts: [
      st("nagasaki", "長崎駅", "Nagasaki Station", "Q1076315", "長崎県", "Nagasaki Prefecture"),
      st("sasebo", "佐世保駅", "Sasebo Station", "Q848748", "長崎県", "Nagasaki Prefecture"),
      st("shimabara", "島原駅", "Shimabara Station", "Q7496811", "長崎県", "Nagasaki Prefecture"),
    ],
  },
  kumamoto: {
    name_ja: "熊本県", name_en: "Kumamoto Prefecture",
    iso: "JP-43",
    box: { south: 32.00, west: 129.32, north: 33.20, east: 131.33 },
    tile: 0.2,
    starts: [
      st("kumamoto", "熊本駅", "Kumamoto Station", "Q969324", "熊本県", "Kumamoto Prefecture"),
      st("aso", "阿蘇駅", "Aso Station", "Q4807479", "熊本県", "Kumamoto Prefecture"),
      st("hitoyoshi", "人吉駅", "Hitoyoshi Station", "Q8190132", "熊本県", "Kumamoto Prefecture"),
    ],
  },
  oita: {
    name_ja: "大分県", name_en: "Oita Prefecture",
    iso: "JP-44",
    box: { south: 32.37, west: 130.82, north: 33.85, east: 132.28 },
    tile: 0.2,
    starts: [
      st("oita", "大分駅", "Oita Station", "Q861542", "大分県", "Oita Prefecture"),
      st("beppu", "別府駅", "Beppu Station", "Q4890935", "大分県", "Oita Prefecture"),
      st("yufuin", "由布院駅", "Yufuin Station", "Q8060317", "大分県", "Oita Prefecture"),
      st("usa", "宇佐駅", "Usa Station", "Q5360282", "大分県", "Oita Prefecture"),
    ],
  },
  miyazaki: {
    name_ja: "宮崎県", name_en: "Miyazaki Prefecture",
    iso: "JP-45",
    box: { south: 31.25, west: 130.70, north: 32.84, east: 132.21 },
    tile: 0.2,
    starts: [
      st("miyazaki", "宮崎駅", "Miyazaki Station", "Q899703", "宮崎県", "Miyazaki Prefecture"),
      st("miyazaki_jingu", "宮崎神宮駅", "Miyazaki-Jingu Station", "Q5357473", "宮崎県", "Miyazaki Prefecture"),
      st("nichinan", "日南駅", "Nichinan Station", "Q7024855", "宮崎県", "Miyazaki Prefecture"),
    ],
  },
  kagoshima: {
    name_ja: "鹿児島県", name_en: "Kagoshima Prefecture",
    iso: "JP-46",
    box: { south: 26.83, west: 128.20, north: 32.33, east: 131.32 },
    tile: 0.2,
    starts: [
      st("kagoshima_chuo", "鹿児島中央駅", "Kagoshima-Chuo Station", "Q1316913", "鹿児島県", "Kagoshima Prefecture"),
      st("kagoshima", "鹿児島駅", "Kagoshima Station", "Q874167", "鹿児島県", "Kagoshima Prefecture"),
      st("ibusuki", "指宿駅", "Ibusuki Station", "Q872956", "鹿児島県", "Kagoshima Prefecture"),
    ],
  },
  okinawa: {
    name_ja: "沖縄県", name_en: "Okinawa Prefecture",
    iso: "JP-47",
    box: { south: 23.84, west: 122.71, north: 28.09, east: 131.56 },
    tile: 0.2,
    starts: [
      st("naha_airport", "那覇空港駅", "Naha Airport Station", "Q841429", "沖縄県", "Okinawa Prefecture"),
      st("prefectural_office", "県庁前駅（ゆいレール）", "Kencho-mae Station (Yui Rail)", "Q7484295", "沖縄県", "Okinawa Prefecture"),
      st("shuri", "首里駅", "Shuri Station", "Q841561", "沖縄県", "Okinawa Prefecture"),
    ],
  },
} as const satisfies Record<string, Area>;

export type AreaId = keyof typeof AREAS;
/** 今、仕入れて公開している地域 */
export const ACTIVE_AREAS: AreaId[] = Object.keys(AREAS) as AreaId[];

/** 四角を tile 度ごとに分ける。名前は位置から決まるので、途中で止めても同じ名前で続きから取れる */
export function tilesOf(a: Area): Array<{ id: string; south: number; west: number; north: number; east: number }> {
  const out = [];
  const r = (x: number) => Math.round(x * 1000) / 1000;
  const ny = Math.ceil((a.box.north - a.box.south) / a.tile - 1e-9);
  const nx = Math.ceil((a.box.east - a.box.west) / a.tile - 1e-9);
  for (let i = 0; i < ny; i++) {
    for (let j = 0; j < nx; j++) {
      const south = r(a.box.south + i * a.tile), west = r(a.box.west + j * a.tile);
      out.push({
        id: `${south.toFixed(2)}_${west.toFixed(2)}`, south, west,
        north: r(Math.min(south + a.tile, a.box.north)), east: r(Math.min(west + a.tile, a.box.east)),
      });
    }
  }
  return out;
}

/** 対応している地域の名前（案内文に使う） */
export const coveredNames = () => ({
  ja: ACTIVE_AREAS.map((k) => AREAS[k].name_ja).join("・"),
  en: ACTIVE_AREAS.map((k) => AREAS[k].name_en).join(", "),
});

type Ring = number[][];
/** 県の境界の形（GeoJSON の Polygon か MultiPolygon） */
export type Geo = { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] };
/** 点が多角形の内側か（穴も考える） */
export function insidePolygon(g: Geo, x: number, y: number): boolean {
  const inRing = (ring: Ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polys.some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}


/** 四角が県の境界に少しでも掛かるか（掛からない四角は問い合わせない） */
export function tileTouches(g: Geo, t: { south: number; west: number; north: number; east: number }): boolean {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  // 境界の点が四角の中にある
  for (const p of polys) for (const ring of p) for (const [x, y] of ring) {
    if (x >= t.west && x <= t.east && y >= t.south && y <= t.north) return true;
  }
  // 四角の中の点（6×6）のどれかが県の中にある（四角が県の内側にすっぽり入っているとき）
  for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) {
    if (insidePolygon(g, t.west + ((t.east - t.west) * j) / 5, t.south + ((t.north - t.south) * i) / 5)) return true;
  }
  return false;
}
