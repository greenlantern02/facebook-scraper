import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet.markercluster';
import iconUrl from 'leaflet/dist/images/marker-icon.png';
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png';
import shadowUrl from 'leaflet/dist/images/marker-shadow.png';
import type { ListingRecord } from '@/src/types';
import { getEffective } from '../listings';

L.Icon.Default.mergeOptions({ iconUrl, iconRetinaUrl, shadowUrl });

interface Props {
  listings: ListingRecord[];
  selectedId: string | null;
  onSelect: (postId: string) => void;
  onDragEnd: (postId: string, lat: number, lon: number) => void;
}

export default function ClusterLayer({ listings, selectedId, onSelect, onDragEnd }: Props) {
  const map = useMap();
  const groupRef = useRef<L.MarkerClusterGroup | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());

  useEffect(() => {
    const group = L.markerClusterGroup({ maxClusterRadius: 50 });
    groupRef.current = group;
    map.addLayer(group);
    return () => {
      map.removeLayer(group);
      groupRef.current = null;
      markersRef.current.clear();
    };
  }, [map]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.clearLayers();
    markersRef.current.clear();

    for (const l of listings) {
      const e = getEffective(l);
      if (e.lat == null || e.lon == null) continue;

      const marker = L.marker([e.lat, e.lon], { draggable: true });
      const rent = e.rent != null ? `$${e.rent}` : 'Rent ?';
      const beds = e.bedrooms != null ? `${e.bedrooms}bd` : '';
      marker.bindPopup(
        `<strong>${rent}</strong> ${beds}<br/>${escapeHtml(e.locationText ?? l.authorName ?? '')}`,
      );
      marker.on('click', () => onSelect(l.postId));
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        onDragEnd(l.postId, p.lat, p.lng);
      });
      markersRef.current.set(l.postId, marker);
      group.addLayer(marker);
    }
  }, [listings, onSelect, onDragEnd]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group || !selectedId) return;
    const marker = markersRef.current.get(selectedId);
    if (!marker) return;
    group.zoomToShowLayer(marker, () => {
      marker.openPopup();
      map.panTo(marker.getLatLng());
    });
  }, [selectedId, map]);

  return null;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
