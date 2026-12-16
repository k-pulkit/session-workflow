import { useQuery } from "@tanstack/react-query";
import { enc, get, type AlignmentRes, type CoverageRes, type DesignRes, type DesignTopicsRes, type PlanRes, type RequirementsRes, type WorkflowRes } from "./api";

/** Shared queries; the session layout invalidates them when a session file changes. */
export const usePlan = (s: string) => useQuery({ queryKey: ["plan", s], queryFn: () => get<PlanRes>(`/api/plan?s=${enc(s)}`), enabled: !!s });
export const useDesign = (s: string) => useQuery({ queryKey: ["design", s], queryFn: () => get<DesignRes>(`/api/design?s=${enc(s)}`), enabled: !!s });
export const useDesignTopics = (s: string) => useQuery({ queryKey: ["design-topics", s], queryFn: () => get<DesignTopicsRes>(`/api/design-topics?s=${enc(s)}`), enabled: !!s });
export const useRequirements = (s: string) => useQuery({ queryKey: ["requirements", s], queryFn: () => get<RequirementsRes>(`/api/requirements?s=${enc(s)}`), enabled: !!s });
export const useCoverage = (s: string) => useQuery({ queryKey: ["coverage", s], queryFn: () => get<CoverageRes>(`/api/coverage?s=${enc(s)}`), enabled: !!s });

/** Alignment for one session, or "all". */
export const useAlignment = (s: string) => useQuery({ queryKey: ["alignment", s], queryFn: () => get<AlignmentRes>(`/api/alignment?session=${enc(s)}`), enabled: !!s });
export const useWorkflow = (s: string) => useQuery({ queryKey: ["workflow", s], queryFn: () => get<WorkflowRes>(`/api/workflow?s=${enc(s)}`), enabled: !!s });
