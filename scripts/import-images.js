/**
 * Script nhập ảnh món ăn từ images/raw/ sang images/dishes/ (WebP <= 100KB, cạnh dài <= 800px)
 * Đồng thời đọc nguồn ảnh từ scripts/credits-input.csv, cập nhật data/dishes.js và CREDITS.md
 * Chạy: node scripts/import-images.js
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
const GROUPS_DIR = path.join(ROOT_DIR, 'images', 'groups');
const DISHES_PATH = path.join(ROOT_DIR, 'data', 'dishes.js');
const IMAGE_GROUPS_PATH = path.join(__dirname, 'image-groups.json');
const CSV_PATH = path.join(__dirname, 'credits-input.csv');
const CREDITS_MD_PATH = path.join(ROOT_DIR, 'CREDITS.md');

const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tiff']);
const MAX_SIZE_BYTES = 100 * 1024; // 100KB
const MAX_DIMENSION = 800;

/**
 * Chuyển chuỗi tiếng Việt có dấu thành slug không dấu
 */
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

/**
 * Đọc và phân tích file CSV đơn giản (hỗ trợ dấu ngoặc kép)
 */
function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

async function loadCreditsCsv() {
  const map = new Map();
  try {
    const content = await fs.readFile(CSV_PATH, 'utf-8');
    const lines = content.split(/\r?\n/).filter(l => l.trim().length > 0);
    for (let i = 1; i < lines.length; i++) {
      const [slug, chu_anh, link_nguon, giay_phep] = parseCsvLine(lines[i]);
      if (slug) {
        map.set(toSlug(slug), {
          imageCredit: chu_anh || '',
          imageSource: link_nguon || '',
          imageLicense: giay_phep || ''
        });
      }
    }
  } catch (err) {
    console.warn('⚠️ Không đọc được scripts/credits-input.csv, bỏ qua nguồn từ CSV.');
  }
  return map;
}

/**
 * Tìm món ăn khớp với tên file (id hoặc slug của tên món)
 */
function findMatchingDish(baseSlug) {
  // 1. Khớp chính xác id
  const byId = DISHES.find(d => d.id.toLowerCase() === baseSlug);
  if (byId) return byId;

  // 2. Khớp chính xác slug tên món
  const byExactSlug = DISHES.find(d => toSlug(d.name) === baseSlug);
  if (byExactSlug) return byExactSlug;

  // 3. Khớp tiền tố slug nếu duy nhất (ví dụ: pho-bo -> pho-bo-tai-lan-ha-noi)
  const prefixMatches = DISHES.filter(d => toSlug(d.name).startsWith(baseSlug + '-'));
  if (prefixMatches.length === 1) return prefixMatches[0];
  if (prefixMatches.length > 1) {
    console.warn(`⚠️ Tên file "${baseSlug}" khớp nhiều món (${prefixMatches.map(d => d.id).join(', ')}). Chọn món đầu tiên: ${prefixMatches[0].id}.`);
    return prefixMatches[0];
  }
  return null;
}

/**
 * Chuyển đổi ảnh sang WebP với cạnh dài <= 800px và dung lượng < 100KB
 */
async function convertToWebpUnder100KB(inputPath, outputPath) {
  let quality = 82;
  let buffer = null;

  while (quality >= 26) {
    buffer = await sharp(inputPath)
      .rotate()
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality })
      .toBuffer();

    if (buffer.length <= MAX_SIZE_BYTES) {
      break;
    }
    quality -= 8;
  }

  await fs.writeFile(outputPath, buffer);
  return { sizeKB: (buffer.length / 1024).toFixed(1), quality };
}

/**
 * Thoát chuỗi dùng trong single-quoted JS string
 */
function escapeJsSingleQuote(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Cập nhật các trường ảnh cho một món ăn trong nội dung file data/dishes.js
 */
function updateDishInSource(sourceText, dishId, fields) {
  const idPattern = new RegExp(`(\\{[^{}]*?id:\\s*'${dishId}'[^{}]*?)\\}`, 's');
  const match = sourceText.match(idPattern);
  if (!match) {
    throw new Error(`Không tìm thấy khối đối tượng của món ${dishId} trong data/dishes.js`);
  }

  let block = match[1];
  // Xóa các trường ảnh cũ nếu đã tồn tại
  block = block.replace(/,\s*\n\s*(?:image|imageAlt|imageCredit|imageSource|imageLicense):\s*'[^']*'/g, '');
  block = block.replace(/\s+$/g, '');

  const extraLines = [
    `    image: '${escapeJsSingleQuote(fields.image)}'`,
    `    imageAlt: '${escapeJsSingleQuote(fields.imageAlt)}'`
  ];
  if (fields.imageCredit) extraLines.push(`    imageCredit: '${escapeJsSingleQuote(fields.imageCredit)}'`);
  if (fields.imageSource) extraLines.push(`    imageSource: '${escapeJsSingleQuote(fields.imageSource)}'`);
  if (fields.imageLicense) extraLines.push(`    imageLicense: '${escapeJsSingleQuote(fields.imageLicense)}'`);

  const updatedBlock = `${block},\n${extraLines.join(',\n')}\n  }`;
  return sourceText.replace(match[0], updatedBlock);
}

async function loadImageGroupsJson() {
  try {
    const raw = await fs.readFile(IMAGE_GROUPS_PATH, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * Cập nhật file CREDITS.md từ danh sách món có ảnh và ảnh dùng chung theo nhóm
 */
async function writeCreditsMarkdown(dishes, imageGroups = {}) {
  const withImg = dishes.filter(d => d.image);
  const dishRows = withImg.length > 0
    ? withImg.map(d => {
        const credit = d.imageCredit || '*(Thiếu chủ ảnh)*';
        const license = d.imageLicense || '*(Thiếu giấy phép)*';
        const source = d.imageSource ? `[Xem nguồn](${d.imageSource})` : '—';
        return `| ${d.id} | ${d.name} | \`${d.image}\` | ${credit} | ${license} | ${source} |`;
      })
    : ['| *(Chưa có món nào có ảnh riêng)* | | | | | |'];

  const groupEntries = Object.entries(imageGroups);
  const groupRows = groupEntries.length > 0
    ? groupEntries.map(([kw, info]) => {
        const credit = info.imageCredit || '*(Thiếu chủ ảnh)*';
        const license = info.imageLicense || '*(Thiếu giấy phép)*';
        const source = info.imageSource ? `[Xem nguồn](${info.imageSource})` : '—';
        return `| ${kw} | \`${info.image}\` | ${credit} | ${license} | ${source} |`;
      })
    : ['| *(Chưa có nhóm nào có ảnh dùng chung)* | | | | |'];

  const md = [
    '# Nguồn ảnh món ăn (Image Credits) — MealMate',
    '',
    'Tài liệu này được cập nhật tự động từ dữ liệu trong `data/dishes.js` và `scripts/image-groups.json`.',
    '',
    '## 1. Ảnh riêng từng món',
    '',
    '| ID | Tên món | Ảnh | Chủ ảnh / Tác giả | Giấy phép | Nguồn |',
    '|---|---|---|---|---|---|',
    ...dishRows,
    '',
    '## 2. Ảnh dùng chung theo nhóm (`searchKeyword`)',
    '',
    '| Từ khóa nhóm (`searchKeyword`) | Ảnh | Chủ ảnh / Tác giả | Giấy phép | Nguồn |',
    '|---|---|---|---|---|',
    ...groupRows,
    ''
  ].join('\n');

  await fs.writeFile(CREDITS_MD_PATH, md, 'utf-8');
}

async function main() {
  await fs.mkdir(RAW_DIR, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(GROUPS_DIR, { recursive: true });

  const creditsMap = await loadCreditsCsv();
  const imageGroups = await loadImageGroupsJson();
  const rawFiles = await fs.readdir(RAW_DIR);
  const imageFiles = rawFiles.filter(f => SUPPORTED_EXTS.has(path.extname(f).toLowerCase()));

  if (imageFiles.length === 0) {
    console.log('ℹ️ Không có ảnh nào trong thư mục images/raw/.');
    return;
  }

  // Tạo bảng ánh xạ slug -> searchKeyword để hỗ trợ nhập ảnh theo nhóm
  const slugToKeyword = new Map();
  for (const d of DISHES) {
    if (d.searchKeyword) {
      slugToKeyword.set(toSlug(d.searchKeyword), d.searchKeyword);
    }
  }

  let dishesSource = await fs.readFile(DISHES_PATH, 'utf-8');
  const updatedDishesMap = new Map(DISHES.map(d => [d.id, { ...d }]));
  let importedCount = 0;

  for (const file of imageFiles) {
    const parsed = path.parse(file);
    const baseSlug = toSlug(parsed.name);
    const inputPath = path.join(RAW_DIR, file);

    // Ưu tiên 1: Khớp chính xác id món hoặc tên món, hoặc nhóm searchKeyword nếu có cờ --groups
    const matchedGroupKw = slugToKeyword.get(baseSlug);
    const dish = process.argv.includes('--groups') ? null : findMatchingDish(baseSlug);

    if (matchedGroupKw && (process.argv.includes('--groups') || !dish)) {
      const webpFileName = `${baseSlug}.webp`;
      const outputPath = path.join(GROUPS_DIR, webpFileName);
      const relativeImagePath = `images/groups/${webpFileName}`;

      const { sizeKB, quality } = await convertToWebpUnder100KB(inputPath, outputPath);
      const creditInfo = creditsMap.get(baseSlug) || {};
      const imageCredit = creditInfo.imageCredit || (imageGroups[matchedGroupKw]?.imageCredit) || '';
      const imageSource = creditInfo.imageSource || (imageGroups[matchedGroupKw]?.imageSource) || '';
      const imageLicense = creditInfo.imageLicense || (imageGroups[matchedGroupKw]?.imageLicense) || '';

      if (!imageCredit || !imageLicense) {
        console.warn(`⚠️ Cảnh báo thiếu nguồn cho nhóm "${matchedGroupKw}" (${webpFileName}). Hãy điền vào scripts/credits-input.csv!`);
      }

      imageGroups[matchedGroupKw] = {
        image: relativeImagePath,
        imageAlt: `Ảnh minh họa ${matchedGroupKw}`,
        imageCredit,
        imageSource,
        imageLicense
      };
      importedCount++;
      console.log(`✅ Đã nhập ảnh nhóm "${matchedGroupKw}": ${file} -> ${relativeImagePath} (${sizeKB} KB, q=${quality})`);
      continue;
    }

    if (!dish) {
      console.warn(`⚠️ Bỏ qua "${file}": không tìm thấy món ăn hoặc nhóm searchKeyword khớp "${baseSlug}".`);
      continue;
    }
    const webpFileName = `${baseSlug}.webp`;
    const outputPath = path.join(OUT_DIR, webpFileName);
    const relativeImagePath = `images/dishes/${webpFileName}`;

    const { sizeKB, quality } = await convertToWebpUnder100KB(inputPath, outputPath);

    const creditInfo =
      creditsMap.get(baseSlug) ||
      creditsMap.get(toSlug(dish.id)) ||
      creditsMap.get(toSlug(dish.name)) ||
      {};

    const imageCredit = creditInfo.imageCredit || dish.imageCredit || '';
    const imageSource = creditInfo.imageSource || dish.imageSource || '';
    const imageLicense = creditInfo.imageLicense || dish.imageLicense || '';

    if (!imageCredit || !imageLicense) {
      console.warn(
        `⚠️ Cảnh báo thiếu nguồn cho "${webpFileName}" (món ${dish.id} - ${dish.name}): ` +
        `${!imageCredit ? 'thiếu chủ ảnh (chu_anh)' : ''} ${!imageLicense ? 'thiếu giấy phép (giay_phep)' : ''}`.trim()
      );
    }

    const fields = {
      image: relativeImagePath,
      imageAlt: `Ảnh món ${dish.name}`,
      imageCredit,
      imageSource,
      imageLicense
    };

    dishesSource = updateDishInSource(dishesSource, dish.id, fields);
    updatedDishesMap.set(dish.id, { ...dish, ...fields });
    importedCount++;

    console.log(`✅ Đã xử lý ${file} -> ${relativeImagePath} (${sizeKB} KB, quality=${quality}) cho món [${dish.id}] ${dish.name}`);
  }

  await fs.writeFile(DISHES_PATH, dishesSource, 'utf-8');
  await fs.writeFile(IMAGE_GROUPS_PATH, JSON.stringify(imageGroups, null, 2) + '\n', 'utf-8');
  await writeCreditsMarkdown(Array.from(updatedDishesMap.values()), imageGroups);

  console.log(`\n🎉 Hoàn tất! Đã nhập ${importedCount} ảnh và cập nhật data/dishes.js, scripts/image-groups.json + CREDITS.md.`);
}

main().catch(err => {
  console.error('❌ Lỗi khi chạy import-images:', err);
  process.exit(1);
});
