export function createPostingCapacity(limit: number) {
  const activeByCompany = new Map<string, number>();
  return {
    acquire(key: string) {
      const active = activeByCompany.get(key) ?? 0;
      if (active >= limit) return undefined;
      activeByCompany.set(key, active + 1);
      return () => {
        const remaining = (activeByCompany.get(key) ?? 1) - 1;
        if (remaining === 0) activeByCompany.delete(key);
        else activeByCompany.set(key, remaining);
      };
    },
  };
}
