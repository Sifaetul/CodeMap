'use client';

import ArchitectureMapView from '@/components/ArchitectureMapView';

export default function ArchitecturePage({ params }: { params: { id: string } }) {
  return <ArchitectureMapView projectId={params.id} />;
}
