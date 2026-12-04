'use client';

import ArchitectureMapView from '@/components/ArchitectureMapView';

export default function SharedArchitecturePage({ params }: { params: { token: string } }) {
  return <ArchitectureMapView shareToken={params.token} />;
}
