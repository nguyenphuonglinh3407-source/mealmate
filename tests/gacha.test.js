/**
 * Kiểm thử tự động (Automated Test) cho MealMate Gacha & Dữ liệu món ăn
 * Chạy bằng lệnh: node tests/gacha.test.js
 */
import assert from 'node:assert/strict';
import { DISHES, getFilteredDishes } from '../data/dishes.js';
import { rollGacha } from '../js/gacha.js';

console.log('=== BẮT ĐẦU KIỂM THỬ MEALMATE ===\n');

// 1. Kiểm tra tính toàn vẹn dữ liệu
const ids = new Set();
for (const dish of DISHES) {
  assert.ok(dish.id, 'Món ăn phải có id');
  assert.ok(!ids.has(dish.id), `Trùng lặp id: ${dish.id}`);
  ids.add(dish.id);
  assert.ok(dish.name && typeof dish.name === 'string', `Thiếu tên ở ${dish.id}`);
  assert.ok(typeof dish.price === 'number' && dish.price > 0, `Giá không hợp lệ ở ${dish.id}`);
  assert.ok(typeof dish.vegetarian === 'boolean', `Thiếu vegetarian boolean ở ${dish.id}`);
  assert.ok(dish.emoji, `Thiếu emoji ở ${dish.id}`);
  assert.ok(dish.comment, `Thiếu comment ở ${dish.id}`);
}
console.log(`✅ Kiểm tra dữ liệu: ${DISHES.length} món, 0 trùng lặp ID.`);

// 2. Test 1: "Chỉ mặn" gắp 300 lần -> KHÔNG ra món chay nào
const meatPool = getFilteredDishes({ diet: 'meat' });
assert.ok(meatPool.length > 0, 'Danh sách món mặn không được rỗng');
let vegInMeatCount = 0;
for (let i = 0; i < 300; i++) {
  const picked = rollGacha(meatPool);
  assert.ok(picked, 'rollGacha phải trả về món ăn');
  if (picked.vegetarian === true) {
    vegInMeatCount++;
  }
}
assert.equal(vegInMeatCount, 0, `Lỗi: Gắp chế độ Chỉ mặn 300 lần nhưng ra ${vegInMeatCount} món chay!`);
console.log(`✅ Test "Chỉ mặn" (300 lần gắp): 300/300 món mặn, 0 món chay (PASSED).`);

// 3. Test 2: "Chỉ chay" gắp 300 lần -> KHÔNG ra món mặn nào
const vegPool = getFilteredDishes({ diet: 'veg' });
assert.ok(vegPool.length > 0, 'Danh sách món chay không được rỗng');
let meatInVegCount = 0;
for (let i = 0; i < 300; i++) {
  const picked = rollGacha(vegPool);
  assert.ok(picked, 'rollGacha phải trả về món ăn');
  if (picked.vegetarian === false) {
    meatInVegCount++;
  }
}
assert.equal(meatInVegCount, 0, `Lỗi: Gắp chế độ Chỉ chay 300 lần nhưng ra ${meatInVegCount} món mặn!`);
console.log(`✅ Test "Chỉ chay" (300 lần gắp): 300/300 món chay, 0 món mặn (PASSED).`);

// 4. Test 3: "Tất cả" gắp 500 lần -> Báo tỉ lệ chay/mặn thực tế, mục tiêu chay dưới 30%
const allPool = getFilteredDishes({ diet: 'all' });
let allVegRolls = 0;
let allMeatRolls = 0;
for (let i = 0; i < 500; i++) {
  const picked = rollGacha(allPool);
  assert.ok(picked, 'rollGacha phải trả về món ăn');
  if (picked.vegetarian) {
    allVegRolls++;
  } else {
    allMeatRolls++;
  }
}
const vegPercent = (allVegRolls / 500) * 100;
const meatPercent = (allMeatRolls / 500) * 100;
console.log(`📊 Test "Tất cả" (500 lần gắp):`);
console.log(`   - Món chay: ${allVegRolls}/500 (${vegPercent.toFixed(1)}%)`);
console.log(`   - Món mặn:  ${allMeatRolls}/500 (${meatPercent.toFixed(1)}%)`);
assert.ok(vegPercent < 30, `Mục tiêu chay dưới 30% nhưng thực tế là ${vegPercent.toFixed(1)}%`);
console.log(`✅ Tỉ lệ chay thực tế (${vegPercent.toFixed(1)}%) đạt mục tiêu dưới 30% (PASSED).`);

console.log('\n🎉 TẤT CẢ CÁC TEST ĐỀU ĐẠT!');
