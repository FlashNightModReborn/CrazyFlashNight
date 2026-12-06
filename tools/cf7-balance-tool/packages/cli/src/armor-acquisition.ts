/** Retail K-shop evidence stays strictly separated from paid crafting recipes. */
export function armorKShopFile(evidenceRef: string): string {
  if (!/^data\/kshop\/[^#]+\.json$/.test(evidenceRef) || evidenceRef.includes("..") || evidenceRef.includes("\\")) {
    throw new Error(`${evidenceRef}: 零售 K 点证据仅允许仓库内 data/kshop/<文件>.json`);
  }
  return evidenceRef;
}

export function armorCraftingRecipeRef(evidenceRef: string): { file: string; recipeId: string } {
  const parts = evidenceRef.split("#");
  const file = parts[0] ?? "";
  const recipeId = parts[1] ?? "";
  if (
    parts.length !== 2 ||
    !/^data\/crafting\/[^#]+\.json$/.test(file) ||
    file.includes("..") ||
    file.includes("\\") ||
    recipeId.trim() === ""
  ) {
    throw new Error(`${evidenceRef}: 合成 K 点证据必须指向 data/crafting/<文件>.json#<recipeId>`);
  }
  return { file, recipeId };
}

/** An explicit scope can verify new records while reporting unrelated catalog gaps separately. */
export function armorItemScope(args: string[], names: string[]): Set<string> | undefined {
  if (args.length === 0) return undefined;
  if (args.length !== 2 || args[0] !== "--items") throw new Error("定向核验使用 --items 名称1,名称2");
  const selected = args[1]!.split(",").map((name) => name.trim());
  if (selected.some((name) => !name || !names.includes(name)) || new Set(selected).size !== selected.length) {
    throw new Error("定向核验名单必须逐项存在于 plan，且不可重复或为空");
  }
  return new Set(selected);
}

export function readArmorKShopPrices(parsed: unknown, evidenceRef: string): Map<string, number> {
  armorKShopFile(evidenceRef);
  if (!Array.isArray(parsed)) throw new Error(`${evidenceRef}: 需要条目数组`);
  const result = new Map<string, number>();
  for (const [index, raw] of parsed.entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${evidenceRef}[${index}]: 需要对象`);
    const entry = raw as Record<string, unknown>;
    const item = entry.item;
    const rawPrice = entry.price;
    // Existing K-shop JSON uses both numbers and decimal strings.
    const price = typeof rawPrice === "string" && /^\d+$/.test(rawPrice) ? Number(rawPrice) : rawPrice;
    if (typeof item !== "string" || item.trim() === "") throw new Error(`${evidenceRef}[${index}]: 缺少商品名称`);
    if (typeof price !== "number" || !Number.isSafeInteger(price) || price < 0) throw new Error(`${evidenceRef}[${index}]: K点售价必须为非负整数`);
    if (result.has(item)) throw new Error(`${evidenceRef}: 重复条目 ${item}`);
    result.set(item, price);
  }
  return result;
}

export function readArmorCraftingKPointCost(
  parsed: unknown,
  evidenceRef: string,
): { itemName: string; kprice: number } {
  const { recipeId } = armorCraftingRecipeRef(evidenceRef);
  if (!Array.isArray(parsed)) throw new Error(`${evidenceRef}: 需要条目数组`);
  let matched: { itemName: string; kprice: number } | undefined;
  for (const [index, raw] of parsed.entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${evidenceRef}[${index}]: 需要对象`);
    const entry = raw as Record<string, unknown>;
    if (entry.recipeId !== recipeId) continue;
    const itemName = entry.name;
    // Paid crafting recipes keep their numeric kprice contract and never fall back to gold price.
    const kprice = entry.kprice;
    if (typeof itemName !== "string" || itemName.trim() === "") throw new Error(`${evidenceRef}[${index}]: 缺少产物名称`);
    if (typeof kprice !== "number" || !Number.isSafeInteger(kprice) || kprice <= 0) {
      throw new Error(`${evidenceRef}[${index}]: 付费合成 K 点门槛 kprice 必须为正整数`);
    }
    if (matched !== undefined) throw new Error(`${evidenceRef}: 重复 recipeId ${recipeId}`);
    matched = { itemName, kprice };
  }
  if (matched === undefined) throw new Error(`${evidenceRef}: 找不到唯一的合成配方`);
  return matched;
}
