/**
 * Verifies that an already-parsed RFC 8259 JSON string contains no duplicate keys in any object,
 * catching collisions (including Unicode-escaped duplicates) that `JSON.parse` would silently
 * collapse.
 *
 * @throws {Error} when any JSON object in `text` declares the same decoded key more than once.
 */
export function assertNoDuplicateJsonObjectKeys(text: string, sourceLabel: string): void {
  type Container =
    | { readonly kind: 'object'; readonly seenKeys: Set<string>; expectKey: boolean }
    | { readonly kind: 'array' };
  const stack: Container[] = [];
  let index = 0;
  while (index < text.length) {
    const ch = text[index];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      index++;
      continue;
    }
    if (ch === '{') {
      stack.push({ kind: 'object', seenKeys: new Set(), expectKey: true });
      index++;
      continue;
    }
    if (ch === '}') {
      stack.pop();
      index++;
      continue;
    }
    if (ch === '[') {
      stack.push({ kind: 'array' });
      index++;
      continue;
    }
    if (ch === ']') {
      stack.pop();
      index++;
      continue;
    }
    if (ch === ',') {
      const top = stack.at(-1);
      if (top?.kind === 'object') top.expectKey = true;
      index++;
      continue;
    }
    if (ch === ':') {
      const top = stack.at(-1);
      if (top?.kind === 'object') top.expectKey = false;
      index++;
      continue;
    }
    if (ch === '"') {
      const start = index;
      index++;
      while (index < text.length) {
        const inner = text[index];
        if (inner === '\\') {
          index += 2;
          continue;
        }
        if (inner === '"') {
          index++;
          break;
        }
        index++;
      }
      const top = stack.at(-1);
      if (top?.kind === 'object' && top.expectKey) {
        const key: unknown = JSON.parse(text.slice(start, index));
        if (typeof key === 'string') {
          if (top.seenKeys.has(key)) {
            throw new Error(
              `${sourceLabel} lists duplicate key ${JSON.stringify(key)}`,
            );
          }
          top.seenKeys.add(key);
        }
        top.expectKey = false;
      }
      continue;
    }
    index++;
  }
}
