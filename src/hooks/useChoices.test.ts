// SPDX-License-Identifier: AGPL-3.0-or-later
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Choice } from '../lib/choices';
import { useChoices } from './useChoices';

const SERVER = 'https://api.example.com';
const LIST: Choice[] = [{ id: 'c1', name: 'Head office' }];

describe('useChoices', () => {
  it('is undefined while the list loads, then the list', async () => {
    const read = vi.fn(async () => Promise.resolve(LIST));
    const { result } = renderHook(() => useChoices(`${SERVER}/loads`, read));
    expect(result.current).toBeUndefined();
    await waitFor(() => {
      expect(result.current).toEqual(LIST);
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('offers nothing when the list cannot be read', async () => {
    const read = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
    const { result } = renderHook(() => useChoices(`${SERVER}/unreachable`, read));
    await waitFor(() => {
      expect(result.current).toEqual([]);
    });
  });

  it('reads one url once for every page that asks', async () => {
    const read = vi.fn(async () => Promise.resolve(LIST));
    const url = `${SERVER}/shared`;
    const first = renderHook(() => useChoices(url, read));
    const second = renderHook(() => useChoices(url, read));
    await waitFor(() => {
      expect(first.result.current).toEqual(LIST);
      expect(second.result.current).toEqual(LIST);
    });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
