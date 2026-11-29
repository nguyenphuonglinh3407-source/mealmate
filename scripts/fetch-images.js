/**
 * Script tự động tìm và tải ảnh món ăn tự do (CC0, CC BY, CC BY-SA, Public Domain)
 * từ Wikimedia Commons qua MediaWiki API cho MealMate.
 *
 * Cách dùng:
 *   node scripts/fetch-images.js            # Chạy mặc định 1 lô 20 món chưa có ảnh
 *   node scripts/fetch-images.js --limit=10 # Tùy chỉnh số lượng món mỗi lô
 *
 * Lưu ý:
 * - Tối đa ~1 yêu cầu / giây (tôn trọng rate limit MediaWiki API).
 * - Không cào Google Images, không hotlink.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { DISHES } from '../data/dishes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT_DIR, 'images', 'raw');
const OUT_DIR = path.join(ROOT_DIR, 'images', 'dishes');
const DISHES_PATH = path.join(ROOT_DIR, 'data', 'dishes.js');
const CREDITS_MD_PATH = path.join(ROOT_DIR, 'CREDITS.md');
const MISSING_CSV_PATH = path.join(__dirname, 'missing-images.csv');
const CREDITS_INPUT_CSV_PATH = path.join(__dirname, 'credits-input.csv');

const USER_AGENT = 'MealMateFoodApp/1.0 (https://github.com/nguyenphuonglinh3407-source/gap-gi-an-nay; educational-noncommercial) Node.js';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const REQUEST_DELAY_MS = 1100; // ~1 yêu cầu mỗi giây
const MAX_SIZE_BYTES = 100 * 1024; // 100KB
const MAX_DIMENSION = 800;

// Danh sách tên gốc phổ biến giúp rút gọn chính xác tên món ăn Việt Nam
const KNOWN_ROOT_DISHES = [
  'phở bò', 'phở gà', 'phở cuốn', 'phở chay',
  'bún chả', 'bún bò huế', 'bún đậu mắm tôm', 'bún riêu', 'bún thịt nướng',
  'bún mắm', 'bún thang', 'bún cá', 'bún mọc', 'bún bò nam bộ',
  'bánh mì', 'bánh xèo', 'bánh cuốn', 'bánh canh', 'bánh bao', 'bánh giò',
  'bánh bèo', 'bánh đa cua', 'bánh đúc', 'bánh tráng trộn', 'bánh tráng nướng',
  'cơm tấm', 'cơm gà', 'cơm chiên', 'cơm niêu', 'cơm rang', 'cơm trộn',
  'hủ tiếu', 'mì quảng', 'cao lầu', 'miến lươn', 'miến xào',
  'xôi xéo', 'xôi gấc', 'xôi gà', 'xôi khúc', 'cháo lòng', 'cháo sườn', 'cháo ếch',
  'gỏi cuốn', 'nem chua rán', 'nem rán', 'chả giò', 'chả cá',
  'lẩu thái', 'lẩu bò', 'lẩu gà', 'lẩu mắm', 'lẩu dê', 'lẩu ếch', 'lẩu nấm', 'lẩu kim chi',
  'cà phê sữa đá', 'cà phê muối', 'bạc xỉu', 'trà sữa', 'trà đào', 'nước mía',
  'sinh tố bơ', 'chè bưởi', 'kombucha', 'matcha',
  'mì ý', 'bít tết', 'sushi', 'ramen', 'bibimbap', 'khoai tây chiên', 'khoai lang kén'
];

const STOP_WORDS = new Set([
  'chay', 'mặn', 'nóng', 'hổi', 'giòn', 'rụm', 'tan', 'thơm', 'lừng', 'ngon',
  'đậm', 'đà', 'thanh', 'mát', 'béo', 'ngậy', 'cay', 'nồng', 'xè', 'ngọt',
  'chua', 'sần', 'sật', 'vàng', 'ươm', 'hà', 'nội', 'sài', 'gòn', 'huế',
  'đà', 'nẵng', 'miền', 'tây', 'trung', 'bắc', 'kiểu', 'truyền', 'thống',
  'đặc', 'biệt', 'thập', 'cẩm', 'tự', 'chọn', 'siêu', 'cực', 'nhất', 'tươi'
]);

const BANNED_KEYWORDS = [
  'logo', 'icon', 'map', 'diagram', 'chart', 'flag', 'coat of arms', 'banner',
  'poster', 'menu', 'sign', 'portrait', 'selfie', 'person', 'people', 'chef',
  'cook', 'vendor', 'building', 'street view', 'illustration', 'drawing',
  'sketch', 'cartoon', 'vector', 'infographic', 'text', 'screenshot', 'stamp'
];

let lastRequestTime = 0;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function rateLimitedFetch(url, options = {}) {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < REQUEST_DELAY_MS) {
    await sleep(REQUEST_DELAY_MS - elapsed);
  }
  lastRequestTime = Date.now();

  return fetch(url, {
    ...options,
    headers: {
      'User-Agent': USER_AGENT,
      ...(options.headers || {})
    }
  });
}

function toSlug(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Rút gọn tên món ăn chi tiết về tên gốc để tìm kiếm hiệu quả trên Wikimedia Commons
 * Ví dụ: "Phở bò tái lăn Hà Nội" -> "phở bò"
 */
function extractRootDishName(name) {
  const lower = name.toLowerCase().trim();
  for (const root of KNOWN_ROOT_DISHES) {
    if (lower.includes(root)) {
      return root;
    }
  }
  // Nếu chưa có trong danh sách biết trước: lấy 2-3 từ đầu tiên không nằm trong STOP_WORDS
  const words = lower.split(/\s+/).filter(w => !STOP_WORDS.has(w));
  return words.slice(0, Math.min(3, words.length)).join(' ') || lower;
}

/**
 * Kiểm tra giấy phép có thuộc nhóm tự do hợp lệ (CC0, CC BY, CC BY-SA, Public Domain) không
 */
function isFreeLicense(licenseName) {
  if (!licenseName) return false;
  const norm = licenseName.trim().toUpperCase();
  if (norm.includes('NC') || norm.includes('ND') || norm.includes('FAIR USE') || norm.includes('COPYRIGHT')) {
    return false;
  }
  return (
    norm.includes('CC0') ||
    norm.includes('CC-ZERO') ||
    norm.includes('PUBLIC DOMAIN') ||
    /^PD($|[\s-])/.test(norm) ||
    /CC[\s-]?BY([\s-]?SA)?/.test(norm)
  );
}

/**
 * Kiểm tra ứng viên ảnh từ MediaWiki API có phải ảnh chụp món ăn thật, hợp lệ không
 */
function evaluateCandidate(page) {
  const title = (page.title || '').toLowerCase();
  const info = page.imageinfo && page.imageinfo[0];
  if (!info || !info.url) return null;

  // Chỉ nhận JPEG, PNG, WebP
  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!allowedMimes.has(info.mime)) return null;

  // Kích thước tối thiểu để ảnh không quá mờ/nhỏ và tỉ lệ hợp lý
  if (!info.width || !info.height || info.width < 400 || info.height < 300) return null;
  const aspect = Math.max(info.width / info.height, info.height / info.width);
  if (aspect > 2.5) return null;

  const meta = info.extmetadata || {};
  const licenseShort = stripHtml(meta.LicenseShortName?.value || '');
  if (!isFreeLicense(licenseShort)) return null;

  const artist = stripHtml(meta.Artist?.value || meta.Credit?.value || '');
  // Nếu không phải Public Domain/CC0 thì bắt buộc phải có tác giả rõ ràng
  const isPdOrCc0 = /CC0|PUBLIC DOMAIN|PD/i.test(licenseShort);
  if (!isPdOrCc0 && !artist) return null;

  const desc = stripHtml(meta.ImageDescription?.value || '').toLowerCase();
  const categories = stripHtml(meta.Categories?.value || '').toLowerCase();
  const combinedText = `${title} ${desc} ${categories}`;

  for (const banned of BANNED_KEYWORDS) {
    if (combinedText.includes(banned)) {
      return null;
    }
  }

  return {
    title: page.title,
    url: info.url,
    descriptionUrl: info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
    mime: info.mime,
    width: info.width,
    height: info.height,
    credit: artist || 'Public Domain',
    license: licenseShort
  };
}

/**
 * Tìm kiếm ảnh phù hợp trên Wikimedia Commons theo truy vấn
 */
async function searchWikimediaCommons(query) {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrnamespace: '6', // File namespace
    gsrsearch: `${query} filetype:bitmap`,
    gsrlimit: '10',
    prop: 'imageinfo',
    iiprop: 'url|mime|size|extmetadata',
    format: 'json',
    origin: '*'
  });

  const url = `${COMMONS_API}?${params.toString()}`;
  const res = await rateLimitedFetch(url);
  if (!res.ok) {
    throw new Error(`MediaWiki API trả lỗi HTTP ${res.status}`);
  }
  const data = await res.json();
  const pages = data?.query?.pages ? Object.values(data.query.pages) : [];

  // Sắp xếp theo index tìm kiếm gốc của MediaWiki
  pages.sort((a, b) => (a.index || 999) - (b.index || 999));

  for (const page of pages) {
    const candidate = evaluateCandidate(page);
    if (candidate) {
      return candidate;
    }
  }
  return null;
}

/**
 * Tải ảnh về images/raw/ và chuyển sang WebP <= 100KB, cạnh dài <= 800px vào images/dishes/
 */
async function downloadAndConvertImage(candidate, slug) {
  const res = await rateLimitedFetch(candidate.url);
  if (!res.ok) {
    throw new Error(`Tải ảnh thất bại HTTP ${res.status}`);
  }
  const arrayBuf = await res.arrayBuffer();
  const rawBuffer = Buffer.from(arrayBuf);

  const ext = candidate.mime === 'image/png' ? '.png' : candidate.mime === 'image/webp' ? '.webp' : '.jpg';
  const rawPath = path.join(RAW_DIR, `${slug}${ext}`);
  await fs.writeFile(rawPath, rawBuffer);

  const webpFileName = `${slug}.webp`;
  const outPath = path.join(OUT_DIR, webpFileName);

  let quality = 82;
  let webpBuffer = null;
  while (quality >= 26) {
    webpBuffer = await sharp(rawBuffer)
      .rotate()
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality })
      .toBuffer();

    if (webpBuffer.length <= MAX_SIZE_BYTES) {
      break;
    }
    quality -= 8;
  }

  await fs.writeFile(outPath, webpBuffer);
  return {
    relativeImagePath: `images/dishes/${webpFileName}`,
    sizeKB: (webpBuffer.length / 1024).toFixed(1),
    quality
  };
}

function escapeJsSingleQuote(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function updateDishInSource(sourceText, dishId, fields) {
  const idPattern = new RegExp(`(\\{[^{}]*?id:\\s*'${dishId}'[^{}]*?)\\}`, 's');
  const match = sourceText.match(idPattern);
  if (!match) {
    throw new Error(`Không tìm thấy món ${dishId} trong data/dishes.js`);
  }

  let block = match[1];
  block = block.replace(/,\s*\n\s*(?:image|imageAlt|imageCredit|imageSource|imageLicense):\s*'[^']*'/g, '');
  block = block.replace(/\s+$/g, '');

  const extraLines = [
    `    image: '${escapeJsSingleQuote(fields.image)}'`,
    `    imageAlt: '${escapeJsSingleQuote(fields.imageAlt)}'`,
    `    imageCredit: '${escapeJsSingleQuote(fields.imageCredit)}'`,
    `    imageSource: '${escapeJsSingleQuote(fields.imageSource)}'`,
    `    imageLicense: '${escapeJsSingleQuote(fields.imageLicense)}'`
  ];

  const updatedBlock = `${block},\n${extraLines.join(',\n')}\n  }`;
  return sourceText.replace(match[0], updatedBlock);
}

async function writeCreditsMarkdown(dishes) {
  const withImg = dishes.filter(d => d.image);
  const rows = withImg.length > 0
    ? withImg.map(d => {
        const credit = d.imageCredit || '*(Thiếu chủ ảnh)*';
        const license = d.imageLicense || '*(Thiếu giấy phép)*';
        const source = d.imageSource ? `[Xem nguồn](${d.imageSource})` : '—';
        return `| ${d.id} | ${d.name} | \`${d.image}\` | ${credit} | ${license} | ${source} |`;
      })
    : ['| *(Chưa có món nào có ảnh)* | | | | | |'];

  const md = [
    '# Nguồn ảnh món ăn (Image Credits) — MealMate',
    '',
    'Tài liệu này được cập nhật tự động từ dữ liệu trong `data/dishes.js`.',
    '',
    '| ID | Tên món | Ảnh | Chủ ảnh / Tác giả | Giấy phép | Nguồn |',
    '|---|---|---|---|---|---|',
    ...rows,
    ''
  ].join('\n');

  await fs.writeFile(CREDITS_MD_PATH, md, 'utf-8');
}

function csvEscape(val) {
  const s = String(val || '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function updateMissingAndCreditsCsv(allDishes) {
  const missingDishes = allDishes.filter(d => !d.image);

  // 1. Ghi scripts/missing-images.csv
  const missingLines = ['slug,ten_mon,ten_file_goi_y'];
  for (const d of missingDishes) {
    const slug = toSlug(d.name);
    missingLines.push(`${csvEscape(slug)},${csvEscape(d.name)},${csvEscape(`${slug}.jpg`)}`);
  }
  await fs.writeFile(MISSING_CSV_PATH, missingLines.join('\n') + '\n', 'utf-8');

  // 2. Cập nhật scripts/credits-input.csv: giữ lại dòng người dùng đã điền sẵn nguồn, bổ sung dòng cho món thiếu
  const existingMap = new Map();
  try {
    const oldCsv = await fs.readFile(CREDITS_INPUT_CSV_PATH, 'utf-8');
    const lines = oldCsv.split(/\r?\n/).filter(Boolean);
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',');
      const slug = (cols[0] || '').replace(/^"|"$/g, '').trim();
      if (slug) existingMap.set(slug, lines[i]);
    }
  } catch {
    // Chưa có file thì tạo mới
  }

  const creditLines = ['slug,chu_anh,link_nguon,giay_phep'];
  for (const [, line] of existingMap) {
    creditLines.push(line);
  }
  for (const d of missingDishes) {
    const slug = toSlug(d.name);
    if (!existingMap.has(slug) && !existingMap.has(d.id)) {
      creditLines.push(`${csvEscape(slug)},,,`);
    }
  }
  await fs.writeFile(CREDITS_INPUT_CSV_PATH, creditLines.join('\n') + '\n', 'utf-8');
}

async function main() {
  const limitArg = process.argv.find(a => a.startsWith('--limit='));
  const batchLimit = limitArg ? Math.max(1, parseInt(limitArg.split('=')[1], 10) || 20) : 20;

  await fs.mkdir(RAW_DIR, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  // Lọc các món chưa có ảnh (hoặc file ảnh chưa tồn tại)
  const pendingDishes = [];
  for (const dish of DISHES) {
    if (!dish.image) {
      pendingDishes.push(dish);
    } else {
      try {
        await fs.access(path.join(ROOT_DIR, dish.image));
      } catch {
        pendingDishes.push(dish);
      }
    }
  }

  const batch = pendingDishes.slice(0, batchLimit);
  console.log(`🔍 Tìm thấy ${pendingDishes.length} món chưa có ảnh. Sẽ xử lý lô ${batch.length} món từ Wikimedia Commons...\n`);

  let dishesSource = await fs.readFile(DISHES_PATH, 'utf-8');
  const updatedDishesMap = new Map(DISHES.map(d => [d.id, { ...d }]));

  let successCount = 0;
  let failedCount = 0;

  for (let i = 0; i < batch.length; i++) {
    const dish = batch[i];
    const rootName = extractRootDishName(dish.name);
    const noAccentRoot = toSlug(rootName).replace(/-/g, ' ');
    const dishSlug = toSlug(dish.name);

    console.log(`[${i + 1}/${batch.length}] [${dish.id}] ${dish.name} -> tìm "${rootName}"...`);

    let candidate = null;
    try {
      candidate = await searchWikimediaCommons(rootName);
      if (!candidate && noAccentRoot !== rootName) {
        candidate = await searchWikimediaCommons(noAccentRoot);
      }
    } catch (err) {
      console.warn(`   ⚠️ Lỗi tìm kiếm API: ${err.message}`);
    }

    if (!candidate) {
      console.log(`   ❌ Không tìm thấy ảnh giấy phép tự do phù hợp -> giữ emoji ${dish.emoji}`);
      failedCount++;
      continue;
    }

    try {
      const { relativeImagePath, sizeKB, quality } = await downloadAndConvertImage(candidate, dishSlug);
      const fields = {
        image: relativeImagePath,
        imageAlt: `Ảnh món ${dish.name}`,
        imageCredit: candidate.credit,
        imageSource: candidate.descriptionUrl,
        imageLicense: candidate.license
      };

      dishesSource = updateDishInSource(dishesSource, dish.id, fields);
      updatedDishesMap.set(dish.id, { ...dish, ...fields });
      successCount++;

      console.log(`   ✅ Đã tải & nén: ${relativeImagePath} (${sizeKB} KB, q=${quality}) | ${candidate.license} | ${candidate.credit}`);
    } catch (err) {
      console.warn(`   ⚠️ Lỗi tải/nén ảnh: ${err.message} -> giữ emoji ${dish.emoji}`);
      failedCount++;
    }
  }

  const finalDishes = Array.from(updatedDishesMap.values());
  await fs.writeFile(DISHES_PATH, dishesSource, 'utf-8');
  await writeCreditsMarkdown(finalDishes);
  await updateMissingAndCreditsCsv(finalDishes);

  const totalWithImage = finalDishes.filter(d => d.image).length;
  const totalMissing = finalDishes.length - totalWithImage;

  console.log('\n=== TỔNG KẾT LÔ TẢI ẢNH ===');
  console.log(`✅ Tải thành công trong lô này: ${successCount}/${batch.length}`);
  console.log(`❌ Không tìm thấy / bỏ qua:      ${failedCount}/${batch.length}`);
  console.log(`📊 Toàn kho món hiện tại:        ${totalWithImage} món có ảnh | ${totalMissing} món chưa có ảnh`);
  console.log(`📄 Đã cập nhật data/dishes.js, CREDITS.md, scripts/missing-images.csv và scripts/credits-input.csv`);
}

main().catch(err => {
  console.error('❌ Lỗi script fetch-images:', err);
  process.exit(1);
});
