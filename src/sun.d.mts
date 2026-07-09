// Type declaration for the pure-JS solar math module (src/sun.mjs).
// Kept separate so sun.mjs stays a plain, dependency-free ES module that
// Node can unit-test via dynamic import() with no transpiler.
export function subsolarPoint(date: Date): { lat: number; lon: number };
