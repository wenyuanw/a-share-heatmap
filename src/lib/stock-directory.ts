import { watchlistMaxCount, type ExchangeCode } from "./heatmap-model";

export type StockSearchItem = {
  code: string;
  name: string;
  boardName: string;
  subBoardName: string;
  exchange: ExchangeCode;
};

function normalizeStockToken(raw: string) {
  return raw.trim().toUpperCase().replace(/[\s_-]+/g, "");
}

export function parseStockCodeList(raw: string | null | undefined, maxCount = watchlistMaxCount) {
  if (!raw) {
    return [];
  }

  const tokens = raw
    .split(/[,;|\s]+/)
    .map((token) => normalizeStockToken(token))
    .filter(Boolean);

  return tokens.slice(0, maxCount);
}

function rankStockSearchMatch(stock: StockSearchItem, query: string, token: string) {
  const symbol = stock.code.split(".")[0];
  const codeUpper = stock.code.toUpperCase();
  const sinaSymbol = `${stock.exchange}${symbol}`;
  const name = stock.name;

  if (codeUpper === token || symbol === token || sinaSymbol === token) {
    return 1;
  }

  if (token.length >= 3 && /^\d+$/.test(token) && symbol.startsWith(token)) {
    return 2;
  }

  if (name === query) {
    return 3;
  }

  if (name.startsWith(query)) {
    return 4;
  }

  if (query.length >= 1 && name.includes(query)) {
    return 5;
  }

  return 0;
}

// Share normalization, search ranking and resolution between the API and WebMCP.
export function createStockDirectory<T extends StockSearchItem>(stocks: T[], getStockWeight: (stock: T) => { value: number }) {
  const stockByCode = new Map(stocks.map((stock) => [stock.code, stock]));
  const stocksBySymbol = new Map<string, T[]>();
  for (const stock of stocks) {
    const symbol = stock.code.split(".")[0];
    const matches = stocksBySymbol.get(symbol) ?? [];
    matches.push(stock);
    stocksBySymbol.set(symbol, matches);
  }

  function searchStocks(query: string, limit = 12): StockSearchItem[] {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    const token = normalizeStockToken(trimmed);
    const matches: Array<{ stock: T; rank: number }> = [];

    for (const stock of stocks) {
      const rank = rankStockSearchMatch(stock, trimmed, token);
      if (rank > 0) {
        matches.push({ stock, rank });
      }
    }

    matches.sort((left, right) => {
      if (left.rank !== right.rank) {
        return left.rank - right.rank;
      }

      return getStockWeight(right.stock).value - getStockWeight(left.stock).value;
    });

    const unique = new Map<string, T>();
    for (const match of matches) {
      if (!unique.has(match.stock.code)) {
        unique.set(match.stock.code, match.stock);
      }
      if (unique.size >= limit) {
        break;
      }
    }

    return Array.from(unique.values()).map((stock) => ({
      code: stock.code,
      name: stock.name,
      boardName: stock.boardName,
      subBoardName: stock.subBoardName,
      exchange: stock.exchange,
    }));
  }

  function resolveStocksByCodes(rawCodes: string[]) {
    const resolved: T[] = [];
    const seen = new Set<string>();

    for (const raw of rawCodes) {
      const token = normalizeStockToken(raw);
      if (!token) {
        continue;
      }

      let matches: T[] = [];
      const dotted = token.match(/^(\d{6})\.(SH|SZ|BJ)$/);
      const prefixed = token.match(/^(SH|SZ|BJ)(\d{6})$/);

      if (dotted) {
        const stock = stockByCode.get(`${dotted[1]}.${dotted[2]}`);
        if (stock) {
          matches = [stock];
        }
      } else if (prefixed) {
        const stock = stockByCode.get(`${prefixed[2]}.${prefixed[1]}`);
        if (stock) {
          matches = [stock];
        }
      } else if (/^\d{6}$/.test(token)) {
        matches = stocksBySymbol.get(token) ?? [];
      } else {
        const stock = stockByCode.get(token);
        if (stock) {
          matches = [stock];
        }
      }

      for (const stock of matches) {
        if (seen.has(stock.code)) {
          continue;
        }
        seen.add(stock.code);
        resolved.push(stock);
        if (resolved.length >= watchlistMaxCount) {
          return resolved;
        }
      }
    }

    return resolved;
  }

  return { stockByCode, searchStocks, resolveStocksByCodes };
}
