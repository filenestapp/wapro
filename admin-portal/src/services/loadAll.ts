interface Page<T> {
  data?: T[];
  pagination?: { totalPages?: number };
}

/** Reads every page of a list route. The routes give at most 100 entries at once. */
export const loadAll = async <T>(loadPage: (page: number, pageSize: number) => Promise<Page<T>>): Promise<T[]> => {
  const all: T[] = [];
  for (let page = 1, pages = 1; page <= pages; page += 1) {
    const { data, pagination } = await loadPage(page, 100);
    all.push(...(data || []));
    pages = pagination?.totalPages || 1;
  }
  return all;
};
