# Greenfield characterization suite

Run from `/home/jolanda/Projekty/Koryto26`:

```sh
node --experimental-strip-types --test tests/characterization/*.test.ts
```

The suite uses direct imports into the current new base and intentionally does not skip missing contracts. See [`STATUS.md`](./STATUS.md) for coverage and OPEN/PARTIAL boundaries.
