import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import type { SearchCenter } from '@/src/types';

interface Props {
  center: SearchCenter | null;
  radiusKm: number | null;
  onCenterMove: (lat: number, lon: number) => void;
}

export default function SearchCircle({ center, radiusKm, onCenterMove }: Props) {
  const map = useMap();
  const circleRef = useRef<L.Circle | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    return () => {
      if (circleRef.current) map.removeLayer(circleRef.current);
      if (markerRef.current) map.removeLayer(markerRef.current);
    };
  }, [map]);

  useEffect(() => {
    if (circleRef.current) {
      map.removeLayer(circleRef.current);
      circleRef.current = null;
    }
    if (markerRef.current) {
      map.removeLayer(markerRef.current);
      markerRef.current = null;
    }
    if (!center) return;

    const circle = L.circle([center.lat, center.lon], {
      radius: (radiusKm ?? 5) * 1000,
      color: '#2563eb',
      weight: 2,
      fillOpacity: 0.06,
    }).addTo(map);
    circleRef.current = circle;

    const marker = L.circleMarker([center.lat, center.lon], {
      radius: 8,
      color: '#fff',
      weight: 2,
      fillColor: '#2563eb',
      fillOpacity: 1,
    }).addTo(map);
    marker.bindTooltip(`${center.label} — drag to adjust`, { direction: 'top' });

    // L.CircleMarker has no built-in dragging support; wire it up by hand via
    // mousedown/mousemove/mouseup on the map.
    let dragging = false;
    marker.on('mousedown', () => {
      dragging = true;
      map.dragging.disable();
    });
    map.on('mousemove', (ev: L.LeafletMouseEvent) => {
      if (!dragging) return;
      marker.setLatLng(ev.latlng);
      circle.setLatLng(ev.latlng);
    });
    map.on('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      map.dragging.enable();
      const pos = marker.getLatLng();
      onCenterMove(pos.lat, pos.lng);
    });

    markerRef.current = marker;
  }, [map, center?.lat, center?.lon, center?.label, radiusKm, onCenterMove]);

  useEffect(() => {
    if (circleRef.current) circleRef.current.setRadius((radiusKm ?? 5) * 1000);
  }, [radiusKm]);

  return null;
}
