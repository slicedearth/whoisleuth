import { CASE_PORTABILITY_LIFECYCLE_FAMILY } from './case-portability-lifecycle.mts';
import { CASE_CLAIM_LINKS_LIFECYCLE_FAMILY } from './case-claim-links-lifecycle.mts';
import { EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_FAMILY } from './external-observation-interchange-lifecycle.mts';
import { INVESTIGATION_PORTABILITY_LIFECYCLE_FAMILY } from './investigation-portability-lifecycle.mts';
import { OFFLINE_COMPARISON_LIFECYCLE_FAMILY } from './offline-comparison-lifecycle.mts';
import { CLI_LOOKUP_SCHEMA_LIFECYCLE } from './cli-lookup-lifecycle.mts';
import { DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA_LIFECYCLE } from './domain-control-flight-recorder-lifecycle.mts';
import { DOMAIN_CONTROL_SCHEMA_LIFECYCLE } from './domain-control-manifest-lifecycle.mts';
import { DOMAIN_CONTROL_MONITOR_SCHEMA_LIFECYCLE } from './domain-control-monitor-lifecycle.mts';
import { DOMAIN_CONTROL_REVIEW_SCHEMA_LIFECYCLE } from './domain-control-review-lifecycle.mts';
import { RISK_CALIBRATION_SCHEMA_LIFECYCLE } from './risk-calibration-lifecycle.mts';
import { WORKSPACE_PORTABILITY_LIFECYCLE_FAMILY } from './workspace-portability-lifecycle.mts';
import { ANALYST_INTERCHANGE_LIFECYCLE_FAMILY } from './analyst-interchange-lifecycle.mts';
import { INVESTIGATION_PROJECTIONS_LIFECYCLE_FAMILY } from './investigation-projections.mts';
import { MONITORING_PORTABILITY_LIFECYCLE_FAMILY } from './monitoring-portability-lifecycle.mts';
import { RELATIONSHIP_PORTABILITY_LIFECYCLE_FAMILY } from './relationship-portability.mts';
import { TAB_PORTABILITY_LIFECYCLE_FAMILY } from './tab-portability.mts';
import { PRIVACY_DATA_FLOW_CATALOGUE_LIFECYCLE_FAMILY } from './privacy-data-flow-catalogue.mts';
import { ANALYST_REVIEW_STATE_LIFECYCLE_FAMILY } from './analyst-review-state-lifecycle.mts';
import { CASE_DRAFT_LIFECYCLE_FAMILY } from './case-drafts.mts';
import { CASE_VIEWS_LIFECYCLE_FAMILY } from './case-views-lifecycle.mts';
import { EVIDENCE_CASE_LIFECYCLE_FAMILY } from './evidence-case.mts';
import { REVIEW_SESSION_LIFECYCLE_FAMILY } from './review-session.mts';
import { CANDIDATE_WATCH_REVIEW_LIFECYCLE_FAMILY } from './candidate-watch-review-lifecycle.mts';
import { defineSchemaLifecycleRegistry } from './schema-lifecycle.mts';

export const SCHEMA_LIFECYCLE_REGISTRY = defineSchemaLifecycleRegistry([
  CANDIDATE_WATCH_REVIEW_LIFECYCLE_FAMILY,
  CASE_DRAFT_LIFECYCLE_FAMILY,
  CASE_VIEWS_LIFECYCLE_FAMILY,
  EVIDENCE_CASE_LIFECYCLE_FAMILY,
  REVIEW_SESSION_LIFECYCLE_FAMILY,
  CASE_PORTABILITY_LIFECYCLE_FAMILY,
  CASE_CLAIM_LINKS_LIFECYCLE_FAMILY,
  INVESTIGATION_PORTABILITY_LIFECYCLE_FAMILY,
  EXTERNAL_OBSERVATION_INTERCHANGE_LIFECYCLE_FAMILY,
  OFFLINE_COMPARISON_LIFECYCLE_FAMILY,
  DOMAIN_CONTROL_SCHEMA_LIFECYCLE,
  DOMAIN_CONTROL_REVIEW_SCHEMA_LIFECYCLE,
  DOMAIN_CONTROL_FLIGHT_RECORDER_SCHEMA_LIFECYCLE,
  DOMAIN_CONTROL_MONITOR_SCHEMA_LIFECYCLE,
  CLI_LOOKUP_SCHEMA_LIFECYCLE,
  RISK_CALIBRATION_SCHEMA_LIFECYCLE,
  WORKSPACE_PORTABILITY_LIFECYCLE_FAMILY,
  TAB_PORTABILITY_LIFECYCLE_FAMILY,
  MONITORING_PORTABILITY_LIFECYCLE_FAMILY,
  INVESTIGATION_PROJECTIONS_LIFECYCLE_FAMILY,
  RELATIONSHIP_PORTABILITY_LIFECYCLE_FAMILY,
  ANALYST_INTERCHANGE_LIFECYCLE_FAMILY,
  PRIVACY_DATA_FLOW_CATALOGUE_LIFECYCLE_FAMILY,
  ANALYST_REVIEW_STATE_LIFECYCLE_FAMILY,
]);
