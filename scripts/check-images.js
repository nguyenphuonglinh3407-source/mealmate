/**
 * Script kiểm tra tình trạng ảnh món ăn trong MealMate
 * Báo cáo: món đã có ảnh, món chưa có, ảnh thừa không món nào dùng, ảnh thiếu thông tin nguồn
 * Chạy: node scripts/check-images.js
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DISHES } from '../data/dishes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DISHES_IMG_DIR = path.join(ROOT_DIR, 'images', 'dishes');

async function main() {
  let filesOnDisk = [];
  try {
    const entries = await fs.readdir(DISHES_IMG_DIR);
    filesOnDisk = entries.filter(f => f !== '.gitkeep' && !f.startsWith('.'));
  } catch {
    filesOnDisk = [];
  }

  const diskSet = new Set(filesOnDisk.map(f => `images/dishes/${f}`));
  const referencedImages = new Set();

  const withImage = [];
  const withoutImage = [];
  const missingFile = [];
  const missingCreditInfo = [];

  for (const dish of DISHES) {
    if (dish.image) {
      withImage.push(dish);
      referencedImages.add(dish.image);

      if (!diskSet.has(dish.image)) {
        missingFile.push(dish);
      }
      if (!dish.imageCredit || !dish.imageLicense) {
        missingCreditInfo.push(dish);
      }
    } else {
      withoutImage.push(dish);
    }
  }

  const orphanFiles = filesOnDisk.filter(f => !referencedImages.has(`images/dishes/${f}`));

  console.log('=== BÁO CÁO KIỂM TRA ẢNH MEALMATE ===\n');
  console.log(`📌 Tổng số món trong dữ liệu: ${DISHES.length}`);
  console.log(`✅ Món đã có ảnh:             ${withImage.length}`);
  console.log(`🖼️ Món chưa có ảnh (dùng emoji): ${withoutImage.length}`);
  console.log(`🗑️ Ảnh thừa trong images/dishes/ không món nào dùng: ${orphanFiles.length}`);
  console.log(`⚠️ Ảnh thiếu thông tin nguồn (credit/license):      ${missingCreditInfo.length}`);

  if (withImage.length > 0) {
    console.log('\n--- Danh sách món đã có ảnh ---');
    withImage.forEach(d => {
      console.log(`  - [${d.id}] ${d.name} -> ${d.image}`);
    });
  }

  if (missingFile.length > 0) {
    console.log('\n--- ❌ Món khai báo ảnh nhưng không thấy file trên đĩa ---');
    missingFile.forEach(d => console.log(`  - [${d.id}] ${d.name}: ${d.image}`));
  }

  if (orphanFiles.length > 0) {
    console.log('\n--- 🗑️ File ảnh không có món nào sử dụng ---');
    orphanFiles.forEach(f => console.log(`  - images/dishes/${f}`));
  }

  if (missingCreditInfo.length > 0) {
    console.log('\n--- ⚠️ Món có ảnh nhưng thiếu thông tin nguồn ---');
    missingCreditInfo.forEach(d => {
      const missing = [];
      if (!d.imageCredit) missing.push('imageCredit');
      if (!d.imageLicense) missing.push('imageLicense');
      console.log(`  - [${d.id}] ${d.name} (thiếu: ${missing.join(', ')})`);
    });
  }
}

main().catch(err => {
  console.error('❌ Lỗi khi kiểm tra ảnh:', err);
  process.exit(1);
});
