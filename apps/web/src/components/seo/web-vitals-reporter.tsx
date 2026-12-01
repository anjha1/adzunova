'use client';

import { useEffect } from 'react';
import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from 'web-vitals';

function sendMetric(metric: Metric) {
  const path = (typeof window !== 'undefined' ? window.location.pathname : '/') || '/';
  const payload = JSON.stringify({
    name: metric.name,
    value: Number(metric.value.toFixed(3)),
    rating: metric.rating,
    id: metric.id,
    path: path.slice(0, 256),
  });
  const url = '/api/telemetry/web-vitals';
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const blob = new Blob([payload], { type: 'application/json' });
    navigator.sendBeacon(url, blob);
    return;
  }
  void fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => {});
}

export function WebVitalsReporter() {
  useEffect(() => {
    onCLS(sendMetric);
    onFCP(sendMetric);
    onINP(sendMetric);
    onLCP(sendMetric);
    onTTFB(sendMetric);
  }, []);

  return null;
}
