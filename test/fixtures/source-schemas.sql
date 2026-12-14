create schema compliance;
create schema learning;

create table compliance.scenario (
    id uuid primary key,
    name text not null,
    kind text not null,
    current_run_id uuid
);

create table compliance.person (
    id uuid primary key,
    email_key text not null unique
);

create table compliance.import_batch (
    id uuid primary key,
    status text not null,
    finished_at timestamptz
);

create table compliance.import_file (
    id uuid primary key,
    batch_id uuid not null references compliance.import_batch (id),
    position integer not null,
    original_name text not null
);

create table compliance.calculation_run (
    id uuid primary key,
    scenario_id uuid not null references compliance.scenario (id),
    reference_date date not null default date '2030-06-01',
    status text not null,
    finished_at timestamptz
);

create table compliance.person_result (
    id uuid primary key,
    run_id uuid not null references compliance.calculation_run (id),
    person_id uuid not null references compliance.person (id),
    active boolean not null,
    category text not null,
    primary_bu text,
    bu_supported boolean not null default true,
    manager_person_id uuid references compliance.person (id),
    state text not null,
    obligations integer not null default 0,
    non_compliant integer not null default 0,
    at_risk integer not null default 0,
    compliant_count integer not null default 0
);

create table compliance.learning_activity (
    id uuid primary key,
    provider text not null,
    source_person_ref text,
    source_email text,
    content_id text not null,
    content_name text,
    content_type text,
    completed boolean not null,
    completed_on date,
    observed_hours numeric(14, 6),
    estimated_hours numeric(14, 6),
    activity_date date,
    last_file_id uuid not null references compliance.import_file (id),
    last_row_number integer not null,
    created_at timestamptz not null
);

create table compliance.activity_identity (
    id uuid primary key,
    run_id uuid not null references compliance.calculation_run (id),
    activity_id uuid not null,
    person_id uuid references compliance.person (id),
    status text not null
);

create table compliance.obligation_result (
    id uuid primary key,
    run_id uuid not null references compliance.calculation_run (id),
    person_id uuid not null references compliance.person (id),
    course_id text not null,
    kind text not null,
    deadline date not null,
    deadline_source text not null,
    training_status text not null,
    compliance_status text not null,
    evidence_date date,
    evidence_activity_id uuid,
    completed_late boolean not null
);

create table compliance.rate_result (
    id uuid primary key,
    run_id uuid not null references compliance.calculation_run (id),
    rate text not null,
    scope_type text not null,
    scope_key text not null,
    numerator bigint not null,
    denominator bigint not null
);

create table compliance.kpi_result (
    id uuid primary key,
    run_id uuid not null references compliance.calculation_run (id),
    kpi text not null,
    scope_type text not null,
    scope_key text not null,
    value numeric(24, 10),
    detail text not null
);

create table compliance.ifcam_sync_run (
    id uuid primary key,
    reference_date date not null,
    status text not null,
    kept integer not null,
    added integer not null,
    removed integer not null,
    modified_records integer not null,
    field_changes integer not null,
    exceptions integer not null,
    quarantined integer not null,
    created_at timestamptz not null
);

create table compliance.ifcam_sync_change (
    id uuid primary key,
    sync_run_id uuid not null references compliance.ifcam_sync_run (id),
    change_order integer not null,
    external_id text not null,
    action text not null,
    field text not null,
    before_value text not null,
    after_value text not null,
    cause text not null
);

create table compliance.source_record (
    id uuid primary key,
    dataset_type text not null,
    natural_key text not null,
    record_values text not null
);

create table learning.course (
    course_id text primary key,
    provider text,
    provider_content_id text,
    title text not null,
    category text,
    duration_hours numeric(12, 6),
    cost_eur numeric(12, 2) not null default 0,
    active boolean not null default true,
    external_url text,
    version bigint not null default 0
);

create table learning.training_request (
    request_id text primary key,
    requester_person_id uuid not null,
    course_id text references learning.course (course_id),
    request_date date not null,
    cost_eur numeric(12, 2) not null,
    state text not null,
    stage text,
    updated_at timestamptz not null,
    version bigint not null,
    certification_id text
);

create table learning.approval_decision (
    id uuid primary key,
    request_id text not null references learning.training_request (request_id),
    sequence integer not null,
    stage text not null,
    decision text not null
);

create table learning.certification (
    certification_id text primary key,
    paid boolean not null default false,
    cost_eur numeric(12,2) not null default 0,
    issuer text,
    obtained_date date,
    person_id uuid not null,
    name text not null,
    expiration_date date not null,
    state text not null,
    evidence_reference text,
    evidence_object_key text,
    updated_at timestamptz not null,
    version bigint not null,
    role_relevant boolean not null default true
);

create table learning.assignment (
    assignment_id text primary key,
    person_id uuid not null,
    course_id text not null references learning.course (course_id),
    type text not null,
    assigned_by_person_id uuid,
    assigned_date date not null,
    target_date date,
    state text not null,
    created_at timestamptz not null,
    version bigint not null
);
