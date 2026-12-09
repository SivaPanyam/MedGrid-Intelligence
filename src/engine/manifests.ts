import type { Medicine, ProposalItem, RouteManifest } from '../types/supply';

export function buildRouteManifests(
  proposals: ProposalItem[],
  medById: Record<string, Medicine>
): RouteManifest[] {
  const manifestBuckets = new Map<string, ProposalItem[]>();

  for (const p of proposals) {
    if (
      p.type === 'transfer' &&
      p.donorFacilityId &&
      (p.status === 'approved' || p.status === 'dispatched' || p.status === 'received')
    ) {
      const rw = p.routeWindow || 'Next-Day District Shuttle';
      const bucketKey = `${p.donorFacilityId}::${rw}`;
      const list = manifestBuckets.get(bucketKey) || [];
      list.push(p);
      manifestBuckets.set(bucketKey, list);
    }
  }

  return Array.from(manifestBuckets.entries()).map(([bucketKey, items], idx) => {
    const [originId, routeWindow] = bucketKey.split('::');
    const allReceived = items.every((i) => i.status === 'received');
    const anyDispatched = items.some((i) => i.status === 'dispatched');
    return {
      id: `MNF-26-${String(idx + 1).padStart(2, '0')}`,
      routeWindow,
      originFacilityId: originId,
      destinationFacilityIds: Array.from(new Set(items.map((i) => i.targetFacilityId))),
      coldChainRequired: items.some((i) => medById[i.medicineId]?.coldChain),
      controlledEscortRequired: items.some((i) => medById[i.medicineId]?.controlled),
      transferIds: items.map((i) => i.id),
      totalUnits: items.reduce((s, i) => s + i.quantity, 0),
      estimatedTransportCostInr: Math.max(...items.map((i) => i.transferCostInr || 420)),
      status: allReceived ? 'Delivered' : anyDispatched ? 'In Transit' : 'Ready for Dispatch',
    };
  });
}
