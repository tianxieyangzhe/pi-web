import { createContext, type RefCallback } from 'react';

// Keep the selections with the composer while the inspection window mounts and unmounts.
export const InspectionControls = createContext<HTMLDivElement | null>(null);
export const InspectionControlsRef = createContext<RefCallback<HTMLDivElement> | null>(null);
