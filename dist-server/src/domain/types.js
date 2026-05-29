/**
 * Core domain types for the API Status Tracker.
 *
 * These types model the pure-domain layer described in `design.md`
 * (sections "Components and Interfaces" and "Data Models") and are
 * shared across the importers, persistence adapter, reporter and UI.
 *
 * Traceability: Requirements 2.1, 3.1, 3.2, 5.1, 5.3, 6.4, 8.1.
 */
/**
 * Composes the canonical {@link EstadosMap} key for a given endpoint
 * and tracking environment.
 *
 * The separator `'::'` is chosen because it cannot collide with the
 * `gen_<hex32>` IDs produced by the Hasher and is unlikely to appear in
 * Insomnia-native `_id` values (which use `<prefix>_<hash>` form).
 *
 * Traceability: Requirements 5.1, 5.2.
 */
export function keyOf(endpointId, env) {
    return `${endpointId}::${env}`;
}
//# sourceMappingURL=types.js.map