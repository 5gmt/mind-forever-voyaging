import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  EXPECTED_API_BASE_URL,
  loadPolicyFromFile,
  sha256Hex,
} from "../../scripts/ci-dispatch/contract.mjs";
import {
  createDisabledLedger,
  enableLedger,
  serializeLedger,
} from "../../scripts/ci-dispatch/state.mjs";
import {
  EXPECTED_PROBE_WORKFLOW_PATH,
  FIXTURE_STATE_BRANCH,
  FIXTURE_STATE_FILE,
  FIXTURE_STATE_REF,
  MAX_GET_REQUESTS,
  MAX_MUTATION_REQUESTS,
  READ_PROBE_BASE_SHA,
  READ_PROBE_FULL_RUN_ATTEMPT,
  READ_PROBE_FULL_RUN_ID,
  READ_PROBE_HEAD_SHA,
  READ_PROBE_PR,
  READ_PROBE_REVIEW_ID,
  buildFixturePolicy,
  createGuardedProbeFetch,
  runDispatchProbe,
  validateProbeEnvironment,
} from "../../scripts/ci-dispatch/probe.mjs";

const REPO_ROOT = resolve(new URL("../..", import.meta.url).pathname);
const POLICY_PATH = resolve(REPO_ROOT, ".github/ci-dispatch-policy.json");
const { policy: prodPolicy, policyDigest: prodPolicyDigest } = loadPolicyFromFile(POLICY_PATH);
const { fixturePolicy, fixturePolicyDigest } = buildFixturePolicy(prodPolicy);

const SOURCE_SHA = "15bf3f1825eb37fb1ea1030e131a26aeb5cf96fd";
const OTHER_SHA = "9".repeat(40);
const BASE_TREE_SHA = "2".repeat(40);
const HEAD_TREE_SHA = "3".repeat(40);
const REPO_PREFIX = `/repos/${prodPolicy.repository}`;
const WORKFLOW_FILE = prodPolicy.workflow_path.split("/").pop();

function makeResponse(status, body = "", headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    async text() { return text; },
  };
}

function makeStreamingResponse(status, stream, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    body: stream,
  };
}

function makeProbeEnv(overrides = {}) {
  return {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: prodPolicy.repository,
    GITHUB_REPOSITORY_ID: String(prodPolicy.repository_id),
    GITHUB_REF: `refs/heads/${prodPolicy.target_branch}`,
    GITHUB_WORKFLOW_REF: `${prodPolicy.repository}/${EXPECTED_PROBE_WORKFLOW_PATH}@refs/heads/${prodPolicy.target_branch}`,
    GITHUB_WORKFLOW_SHA: SOURCE_SHA,
    GITHUB_SHA: SOURCE_SHA,
    EXPECTED_SOURCE_SHA: SOURCE_SHA,
    GITHUB_RUN_ID: "91001",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_TOKEN: "ghs_probe_secret_token_never_leak",
    ...overrides,
  };
}

function createSimulatedGitHubServer({
  fixtureInitiallyExists = false,
  incompleteReviews = false,
  ancestryBehind = false,
  truncatedTree = false,
  workflowRunsIncomplete = false,
  rootParentsOverride = null,
  duplicateCasCommitSha = false,
  rootRefCreateFailure = null, // null | "500-created" | "500-not-created" | "500-reconcile-fails"
  patchMode = "normal-race", // "normal-race" | "both-succeed" | "patch-409" | "patch-500" | "patch-422-unadvanced" | "patch-200-malformed"
  patch422VerifyGetStatus = null, // e.g. 500 to fail GET immediately after PATCH 422
  onGet = null,
  onMutation = null,
} = {}) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const refs = new Map();
  let deleteCalls = 0;
  let patchCount = 0;
  let fixtureRefGetCount = 0;
  let failNextFixtureRefGet = false;
  let firstCasCommitSha = null;

  // Historical immutable commits & recursive trees for PR #160 read-permission probes.
  commits.set(READ_PROBE_BASE_SHA, {
    sha: READ_PROBE_BASE_SHA,
    tree: { sha: BASE_TREE_SHA },
    parents: [],
  });
  commits.set(READ_PROBE_HEAD_SHA, {
    sha: READ_PROBE_HEAD_SHA,
    tree: { sha: HEAD_TREE_SHA },
    parents: [{ sha: READ_PROBE_BASE_SHA }],
  });
  trees.set(BASE_TREE_SHA, {
    sha: BASE_TREE_SHA,
    truncated: false,
    tree: [{ path: "README.md", mode: "100644", type: "blob", sha: "a".repeat(40) }],
  });
  trees.set(HEAD_TREE_SHA, {
    sha: HEAD_TREE_SHA,
    truncated: truncatedTree,
    tree: [
      { path: "README.md", mode: "100644", type: "blob", sha: "a".repeat(40) },
      { path: "scripts/ci-dispatch/cli.mjs", mode: "100644", type: "blob", sha: "b".repeat(40) },
    ],
  });

  if (fixtureInitiallyExists) {
    const existingLedger = createDisabledLedger({
      policy: fixturePolicy,
      policyDigest: fixturePolicyDigest,
      adoptedSourceSha: SOURCE_SHA,
      now: "2026-12-10T00:00:00Z",
    });
    const content = serializeLedger(existingLedger, fixturePolicy);
    const blobSha = sha256Hex(`blob:${content}`).slice(0, 40);
    const treeSha = sha256Hex(`tree:${blobSha}`).slice(0, 40);
    const commitSha = sha256Hex(`commit:${treeSha}`).slice(0, 40);
    blobs.set(blobSha, { sha: blobSha, encoding: "base64", content: Buffer.from(content, "utf8").toString("base64") });
    trees.set(treeSha, { sha: treeSha, truncated: false, tree: [{ path: FIXTURE_STATE_FILE, mode: "100644", type: "blob", sha: blobSha }] });
    commits.set(commitSha, { sha: commitSha, tree: { sha: treeSha }, parents: [] });
    refs.set(FIXTURE_STATE_REF, { ref: FIXTURE_STATE_REF, object: { type: "commit", sha: commitSha } });
  }

  let reqSeq = 0;
  async function fetchImpl(urlStr, init = {}) {
    reqSeq += 1;
    const reqId = `REQ-${reqSeq}`;
    const url = new URL(urlStr);
    const method = (init.method ?? "GET").toUpperCase();
    const path = url.pathname;

    if (method === "DELETE") {
      deleteCalls += 1;
      return makeResponse(204, "", { "x-github-request-id": reqId });
    }
    if (method === "GET" && onGet) {
      const override = await onGet({ method, path, search: url.search, signal: init.signal, reqId });
      if (override) return override;
    }
    if (method !== "GET" && onMutation) {
      const override = await onMutation({ method, path, body: init.body, signal: init.signal, reqId });
      if (override) return override;
    }

    // Target branch ref.
    if (method === "GET" && path === `${REPO_PREFIX}/git/ref/heads/${prodPolicy.target_branch.split("/").map(encodeURIComponent).join("/")}`) {
      return makeResponse(200, { ref: `refs/heads/${prodPolicy.target_branch}`, object: { type: "commit", sha: SOURCE_SHA } }, { "x-github-request-id": reqId });
    }

    // Read-only permission probes (historical PR #160 + ci.yml runs).
    if (method === "GET" && path === `${REPO_PREFIX}/pulls/${READ_PROBE_PR}`) {
      return makeResponse(200, {
        number: READ_PROBE_PR,
        state: "closed",
        base: { ref: prodPolicy.target_branch, sha: READ_PROBE_BASE_SHA, repo: { id: prodPolicy.repository_id, full_name: prodPolicy.repository } },
        head: { ref: "ci/guarded-full-dispatch-158", sha: READ_PROBE_HEAD_SHA, repo: { id: prodPolicy.repository_id, full_name: prodPolicy.repository } },
      }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path === `${REPO_PREFIX}/compare/${READ_PROBE_BASE_SHA}...${READ_PROBE_HEAD_SHA}`) {
      return makeResponse(200, {
        status: ancestryBehind ? "diverged" : "ahead",
        ahead_by: 5,
        behind_by: ancestryBehind ? 1 : 0,
      }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path === `${REPO_PREFIX}/pulls/${READ_PROBE_PR}/reviews`) {
      if (incompleteReviews) {
        return makeResponse(200, { error: "not-an-array" }, { "x-github-request-id": reqId });
      }
      return makeResponse(200, [
        { id: READ_PROBE_REVIEW_ID, state: "COMMENTED", body: "UNRELATED_REVIEW_BODY_DO_NOT_PRINT" },
      ], { "x-github-request-id": reqId });
    }
    if (method === "GET" && path === `${REPO_PREFIX}/pulls/${READ_PROBE_PR}/files`) {
      return makeResponse(200, [{ filename: "scripts/ci-dispatch/cli.mjs", sha: "1".repeat(40), status: "added" }], { "x-github-request-id": reqId });
    }
    if (method === "GET" && path === `${REPO_PREFIX}/collaborators/${encodeURIComponent(prodPolicy.repository.split("/")[0])}/permission`) {
      return makeResponse(200, { permission: "admin" }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path === `${REPO_PREFIX}/actions/workflows/${encodeURIComponent(WORKFLOW_FILE)}/runs`) {
      if (workflowRunsIncomplete) {
        return makeResponse(200, {
          total_count: 1000,
          workflow_runs: [{ id: READ_PROBE_FULL_RUN_ID, path: prodPolicy.workflow_path, status: "completed", conclusion: "success" }],
        }, {
          "x-github-request-id": reqId,
          link: `<${EXPECTED_API_BASE_URL}${path}?per_page=100&page=2>; rel="next"`,
        });
      }
      return makeResponse(200, {
        total_count: 1,
        workflow_runs: [{ id: READ_PROBE_FULL_RUN_ID, path: prodPolicy.workflow_path, status: "completed", conclusion: "success" }],
      }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path === `${REPO_PREFIX}/actions/runs/${READ_PROBE_FULL_RUN_ID}`) {
      return makeResponse(200, {
        id: READ_PROBE_FULL_RUN_ID,
        path: prodPolicy.workflow_path,
        status: "completed",
        conclusion: "success",
        run_attempt: READ_PROBE_FULL_RUN_ATTEMPT,
      }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path === `${REPO_PREFIX}/actions/runs/${READ_PROBE_FULL_RUN_ID}/attempts/${READ_PROBE_FULL_RUN_ATTEMPT}/jobs`) {
      return makeResponse(200, {
        total_count: 1,
        jobs: [{ id: 1, name: "ci-gate", status: "completed", conclusion: "success" }],
      }, { "x-github-request-id": reqId });
    }

    // Fixture ref read/create/patch.
    if (method === "GET" && path === `${REPO_PREFIX}/git/ref/heads/${FIXTURE_STATE_BRANCH}`) {
      fixtureRefGetCount += 1;
      if (failNextFixtureRefGet) {
        failNextFixtureRefGet = false;
        return makeResponse(patch422VerifyGetStatus ?? 500, { message: "Simulated ref GET failure" }, { "x-github-request-id": reqId });
      }
      const entry = refs.get(FIXTURE_STATE_REF);
      if (!entry) return makeResponse(404, { message: "Not Found" }, { "x-github-request-id": reqId });
      return makeResponse(200, entry, { "x-github-request-id": reqId });
    }
    if (method === "POST" && path === `${REPO_PREFIX}/git/blobs`) {
      const body = JSON.parse(init.body);
      const sha = sha256Hex(`blob:${body.content}`).slice(0, 40);
      blobs.set(sha, { sha, encoding: "base64", content: Buffer.from(body.content, "utf8").toString("base64") });
      return makeResponse(201, { sha }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path.startsWith(`${REPO_PREFIX}/git/blobs/`)) {
      const sha = path.split("/").pop();
      const b = blobs.get(sha);
      return b ? makeResponse(200, b, { "x-github-request-id": reqId }) : makeResponse(404, {}, { "x-github-request-id": reqId });
    }
    if (method === "POST" && path === `${REPO_PREFIX}/git/trees`) {
      const body = JSON.parse(init.body);
      const sha = sha256Hex(`tree:${JSON.stringify(body.tree)}`).slice(0, 40);
      trees.set(sha, { sha, truncated: false, tree: body.tree });
      return makeResponse(201, { sha }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path.startsWith(`${REPO_PREFIX}/git/trees/`)) {
      const sha = path.split("/").pop();
      const t = trees.get(sha);
      return t ? makeResponse(200, t, { "x-github-request-id": reqId }) : makeResponse(404, {}, { "x-github-request-id": reqId });
    }
    if (method === "POST" && path === `${REPO_PREFIX}/git/commits`) {
      const body = JSON.parse(init.body);
      let sha = sha256Hex(`commit:${body.tree}:${JSON.stringify(body.parents)}:${body.message}`).slice(0, 40);
      if (duplicateCasCommitSha && body.parents.length === 1) {
        if (!firstCasCommitSha) firstCasCommitSha = sha;
        else sha = firstCasCommitSha;
      }
      const storedParents = (body.parents.length === 0 && Array.isArray(rootParentsOverride))
        ? rootParentsOverride.map(p => ({ sha: p }))
        : body.parents.map(p => ({ sha: p }));
      commits.set(sha, {
        sha,
        tree: { sha: body.tree },
        parents: storedParents,
      });
      return makeResponse(201, { sha }, { "x-github-request-id": reqId });
    }
    if (method === "GET" && path.startsWith(`${REPO_PREFIX}/git/commits/`)) {
      const sha = path.split("/").pop();
      const c = commits.get(sha);
      return c ? makeResponse(200, c, { "x-github-request-id": reqId }) : makeResponse(404, {}, { "x-github-request-id": reqId });
    }
    if (method === "POST" && path === `${REPO_PREFIX}/git/refs`) {
      const body = JSON.parse(init.body);
      if (refs.has(body.ref)) return makeResponse(422, { message: "Reference already exists" }, { "x-github-request-id": reqId });
      if (rootRefCreateFailure === "500-created") {
        refs.set(body.ref, { ref: body.ref, object: { type: "commit", sha: body.sha } });
        return makeResponse(500, { message: "Upstream 500 after ref creation" }, { "x-github-request-id": reqId });
      }
      if (rootRefCreateFailure === "500-not-created") {
        return makeResponse(500, { message: "Upstream 500 before ref creation" }, { "x-github-request-id": reqId });
      }
      if (rootRefCreateFailure === "500-reconcile-fails") {
        failNextFixtureRefGet = true;
        return makeResponse(500, { message: "Upstream 500 on ref creation" }, { "x-github-request-id": reqId });
      }
      const created = { ref: body.ref, object: { type: "commit", sha: body.sha } };
      refs.set(body.ref, created);
      return makeResponse(201, created, { "x-github-request-id": reqId });
    }
    if (method === "PATCH" && path === `${REPO_PREFIX}/git/refs/heads/${FIXTURE_STATE_BRANCH}`) {
      patchCount += 1;
      const body = JSON.parse(init.body);
      const current = refs.get(FIXTURE_STATE_REF);
      const targetCommit = commits.get(body.sha);
      const isFastForward = current && targetCommit && targetCommit.parents.some(p => p.sha === current.object.sha);

      if (patchMode === "patch-409") {
        return makeResponse(409, { message: "Conflict" }, { "x-github-request-id": reqId });
      }
      if (patchMode === "patch-500") {
        return makeResponse(500, { message: "Internal Server Error" }, { "x-github-request-id": reqId });
      }
      if (patchMode === "patch-422-unadvanced") {
        if (patch422VerifyGetStatus !== null) failNextFixtureRefGet = true;
        return makeResponse(422, { message: "Validation failed without branch move" }, { "x-github-request-id": reqId });
      }
      if (patchMode === "patch-200-malformed") {
        return makeResponse(200, { ref: FIXTURE_STATE_REF, object: { type: "commit", sha: OTHER_SHA } }, { "x-github-request-id": reqId });
      }
      if (patchMode === "both-succeed") {
        const next = { ref: FIXTURE_STATE_REF, object: { type: "commit", sha: body.sha } };
        refs.set(FIXTURE_STATE_REF, next);
        return makeResponse(200, next, { "x-github-request-id": reqId });
      }

      if (!isFastForward) {
        if (patch422VerifyGetStatus !== null) failNextFixtureRefGet = true;
        return makeResponse(422, { message: "Update is not a fast forward" }, { "x-github-request-id": reqId });
      }
      const next = { ref: FIXTURE_STATE_REF, object: { type: "commit", sha: body.sha } };
      refs.set(FIXTURE_STATE_REF, next);
      return makeResponse(200, next, { "x-github-request-id": reqId });
    }

    return makeResponse(404, { message: `Unhandled ${method} ${path}` }, { "x-github-request-id": reqId });
  }

  return {
    fetchImpl,
    refs,
    commits,
    get deleteCalls() { return deleteCalls; },
    get patchCount() { return patchCount; },
    get fixtureRefGetCount() { return fixtureRefGetCount; },
  };
}

test("ci-dispatch-probe.yml enforces workflow_dispatch single input, 3m/2m limits, actions:read, SHA pins, no artifacts, and unchanged production policy", () => {
  const workflowPath = resolve(REPO_ROOT, EXPECTED_PROBE_WORKFLOW_PATH);
  const yaml = readFileSync(workflowPath, "utf8");

  assert.match(yaml, /^name:\s*CI dispatch probe\s*$/m);
  assert.match(yaml, /^on:\s*\n\s+workflow_dispatch:\s*\n\s+inputs:\s*\n\s+expected_source_sha:/m);
  assert.doesNotMatch(yaml, /\b(issue_comment|pull_request|pull_request_target|push|schedule)\s*:/);
  // Single input only: expected_source_sha (no ref/repo/url/workflow inputs).
  const inputBlock = yaml.split("inputs:")[1].split("permissions:")[0];
  assert.doesNotMatch(inputBlock, /^\s{6}(?!expected_source_sha:)[a-z0-9_-]+:/m);

  assert.match(yaml, /^permissions:\s*\{\s*\}\s*$/m);
  assert.match(yaml, /^\s{4}timeout-minutes:\s*3\s*$/m);
  assert.match(yaml, /^\s{8}timeout-minutes:\s*2\s*$/m);
  assert.match(yaml, /^\s{4}concurrency:\s*\n\s{6}group:\s*ci-dispatch-probe-\$\{\{\s*github\.repository\s*\}\}\s*\n\s{6}cancel-in-progress:\s*false\s*$/m);
  assert.doesNotMatch(yaml, /^\s+queue\s*:/m);

  assert.match(yaml, /^\s{6}contents:\s*write\s*$/m);
  assert.match(yaml, /^\s{6}actions:\s*read\s*$/m);
  assert.match(yaml, /^\s{6}pull-requests:\s*read\s*$/m);
  assert.match(yaml, /^\s{6}issues:\s*read\s*$/m);
  assert.doesNotMatch(yaml, /actions:\s*write/);
  assert.doesNotMatch(yaml, /issues:\s*write/);
  assert.doesNotMatch(yaml, /pull-requests:\s*write/);

  // SHA-pinned actions only, no artifacts/cache/npm/continue-on-error.
  const usesLines = yaml.match(/^\s*uses:\s*.+$/gm) ?? [];
  assert.equal(usesLines.length, 2);
  for (const line of usesLines) {
    assert.match(line, /@[0-9a-f]{40}\b/, `Action must be pinned to 40-char commit SHA: ${line}`);
  }
  assert.match(yaml, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(yaml, /persist-credentials:\s*false/);
  assert.match(yaml, /package-manager-cache:\s*false/);
  assert.match(yaml, /GITHUB_WORKFLOW_SHA:\s*\$\{\{\s*github\.workflow_sha\s*\}\}/);
  assert.match(yaml, /EXPECTED_SOURCE_SHA:\s*\$\{\{\s*inputs\.expected_source_sha\s*\}\}/);
  assert.match(yaml, /run:\s*node scripts\/ci-dispatch\/probe\.mjs/);
  assert.doesNotMatch(yaml, /upload-artifact|npm\s+(ci|install)|continue-on-error|actions\/cache/);

  // Production policy remains strictly unchanged and isolated from fixture policy copy.
  assert.equal(prodPolicyDigest, "6fcfa0f0e1401966e2445071c0762e1fc2b98ff4edc3aca5ed3a7a73ff3b569e");
  assert.equal(prodPolicy.state_branch, "ci-dispatch-state");
  assert.equal(fixturePolicy.state_branch, FIXTURE_STATE_BRANCH);
  assert.notEqual(fixturePolicyDigest, prodPolicyDigest);
});

test("validateProbeEnvironment rejects non-workflow_dispatch, wrong repo/ref/SHA/workflow SHA, and attempt != 1 before any write", () => {
  assert.equal(validateProbeEnvironment({ env: makeProbeEnv(), productionPolicy: prodPolicy }).ok, true);

  const negativeCases = [
    ["not-github-actions", { GITHUB_ACTIONS: "false" }],
    ["unexpected-event-name", { GITHUB_EVENT_NAME: "issue_comment" }],
    ["env-repository-mismatch", { GITHUB_REPOSITORY: "other/repo" }],
    ["env-repository-id-mismatch", { GITHUB_REPOSITORY_ID: "999" }],
    ["env-ref-mismatch", { GITHUB_REF: "refs/heads/other-branch" }],
    ["env-workflow-ref-mismatch", { GITHUB_WORKFLOW_REF: `${prodPolicy.repository}/.github/workflows/ci-dispatch.yml@refs/heads/${prodPolicy.target_branch}` }],
    ["env-workflow-sha-mismatch", { GITHUB_WORKFLOW_SHA: OTHER_SHA }],
    ["expected-source-sha-mismatch", { EXPECTED_SOURCE_SHA: OTHER_SHA }],
    ["expected-source-sha-invalid", { EXPECTED_SOURCE_SHA: "not-a-sha" }],
    ["probe-rerun-not-allowed", { GITHUB_RUN_ATTEMPT: "2" }],
  ];
  for (const [expectedCode, overrides] of negativeCases) {
    const res = validateProbeEnvironment({ env: makeProbeEnv(overrides), productionPolicy: prodPolicy });
    assert.equal(res.ok, false, expectedCode);
    assert.equal(res.code, expectedCode);
  }
});

test("createGuardedProbeFetch enforces method, URL, mutation body, fixed fixture ref, data-only tree, parent S, and force=false", async () => {
  const mkGuard = server => createGuardedProbeFetch({
    productionPolicy: prodPolicy,
    fixturePolicy,
    fetchImpl: server.fetchImpl,
    deadlineMs: Date.now() + 60_000,
  });

  // Prohibited endpoints, methods, and origins.
  {
    const g = mkGuard(createSimulatedGitHubServer());
    await assert.rejects(
      () => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/actions/workflows/ci.yml/dispatches`, {
        method: "POST",
        body: JSON.stringify({ ref: "branch" }),
      }),
      err => err.reasonCode === "probe-workflow-dispatch-blocked",
    );
    assert.equal(g.getSnapshot().workflowDispatchAttempts, 1);
    assert.equal(g.getSnapshot().mutationsHalted, true);
  }

  {
    const g = mkGuard(createSimulatedGitHubServer());
    await assert.rejects(
      () => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/refs/heads/${prodPolicy.state_branch}`, {
        method: "PATCH",
        body: JSON.stringify({ sha: OTHER_SHA, force: false }),
      }),
      err => err.reasonCode === "probe-production-state-write-blocked",
    );
    assert.equal(g.getSnapshot().productionStateWrites, 1);
  }

  {
    const g = mkGuard(createSimulatedGitHubServer());
    await assert.rejects(
      () => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/refs/heads/${FIXTURE_STATE_BRANCH}`, {
        method: "DELETE",
      }),
      err => err.reasonCode === "probe-method-disallowed",
    );
  }

  {
    const g = mkGuard(createSimulatedGitHubServer());
    await assert.rejects(
      () => g.guardedFetch("https://evil.example/repos/5gmt/mind-forever-voyaging/git/blobs", {
        method: "POST",
        body: "{}",
      }),
      err => err.reasonCode === "probe-origin-disallowed",
    );
  }

  // Enabled ledger blob MUST be rejected.
  {
    const g = mkGuard(createSimulatedGitHubServer());
    const disabled = createDisabledLedger({ policy: fixturePolicy, policyDigest: fixturePolicyDigest, adoptedSourceSha: SOURCE_SHA, now: "2026-12-11T00:00:00Z" });
    const enabled = enableLedger(disabled, fixturePolicy, { policyDigest: fixturePolicyDigest, adoptedSourceSha: SOURCE_SHA, now: "2026-12-11T00:01:00Z" });
    await assert.rejects(
      () => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, {
        method: "POST",
        body: JSON.stringify({ content: serializeLedger(enabled, fixturePolicy), encoding: "utf-8" }),
      }),
      err => err.reasonCode === "probe-blob-ledger-not-empty-disabled",
    );
  }

  // Tree with base_tree or non-100644/extra file MUST be rejected.
  const validDisabled = createDisabledLedger({ policy: fixturePolicy, policyDigest: fixturePolicyDigest, adoptedSourceSha: SOURCE_SHA, now: "2026-12-11T00:00:00Z" });
  const g1 = mkGuard(createSimulatedGitHubServer());
  const blobRes = await g1.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, {
    method: "POST",
    body: JSON.stringify({ content: serializeLedger(validDisabled, fixturePolicy), encoding: "utf-8" }),
  });
  const blobSha = JSON.parse(await blobRes.text()).sha;

  await assert.rejects(
    () => g1.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/trees`, {
      method: "POST",
      body: JSON.stringify({ base_tree: OTHER_SHA, tree: [{ path: FIXTURE_STATE_FILE, mode: "100644", type: "blob", sha: blobSha }] }),
    }),
    err => err.reasonCode === "probe-tree-body-invalid",
  );

  // Fresh guard up through valid blob+tree, then reject non-orphan root commit.
  const g2 = mkGuard(createSimulatedGitHubServer());
  const b2 = JSON.parse(await (await g2.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, {
    method: "POST",
    body: JSON.stringify({ content: serializeLedger(validDisabled, fixturePolicy), encoding: "utf-8" }),
  })).text()).sha;
  const t2 = JSON.parse(await (await g2.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/trees`, {
    method: "POST",
    body: JSON.stringify({ tree: [{ path: FIXTURE_STATE_FILE, mode: "100644", type: "blob", sha: b2 }] }),
  })).text()).sha;
  await assert.rejects(
    () => g2.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message: "non-orphan root", tree: t2, parents: [SOURCE_SHA] }),
    }),
    err => err.reasonCode === "probe-root-commit-must-be-orphan",
  );

  // Fresh guard up through valid root commit + valid fixture ref, then reject force:true.
  const g3 = mkGuard(createSimulatedGitHubServer());
  const b3 = JSON.parse(await (await g3.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, {
    method: "POST",
    body: JSON.stringify({ content: serializeLedger(validDisabled, fixturePolicy), encoding: "utf-8" }),
  })).text()).sha;
  const t3 = JSON.parse(await (await g3.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/trees`, {
    method: "POST",
    body: JSON.stringify({ tree: [{ path: FIXTURE_STATE_FILE, mode: "100644", type: "blob", sha: b3 }] }),
  })).text()).sha;
  const rootSha = JSON.parse(await (await g3.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/commits`, {
    method: "POST",
    body: JSON.stringify({ message: "root", tree: t3, parents: [] }),
  })).text()).sha;
  await g3.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: FIXTURE_STATE_REF, sha: rootSha }),
  });
  const casCommitSha = JSON.parse(await (await g3.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/commits`, {
    method: "POST",
    body: JSON.stringify({ message: "cand", tree: t3, parents: [rootSha] }),
  })).text()).sha;
  await assert.rejects(
    () => g3.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/refs/heads/${FIXTURE_STATE_BRANCH}`, {
      method: "PATCH",
      body: JSON.stringify({ sha: casCommitSha, force: true }),
    }),
    err => err.reasonCode === "probe-ref-patch-force-not-false",
  );
});

test("runDispatchProbe passes isolated read+concurrent non-force CAS, retains fixture ref, rejects pre-existing fixture ref, and never leaks secrets or review text", async () => {
  const trustedOk = () => ({ ok: true, headSha: SOURCE_SHA, policy: prodPolicy, policyDigest: prodPolicyDigest, workflowCancelInProgressFalse: true });

  // 1. Happy path end-to-end.
  {
    const server = createSimulatedGitHubServer();
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 0);
    assert.equal(out.report.ok, true);
    assert.equal(out.report.code, "probe-passed");
    assert.equal(out.report.cas.rootZeroParentsVerified, true);
    assert.equal(out.report.cas.soleParentVerified, true);
    assert.equal(out.report.cas.finalFixtureState, "exists");
    assert.match(out.report.cas.rootBlobSha, /^[0-9a-f]{40}$/);
    assert.match(out.report.cas.rootTreeSha, /^[0-9a-f]{40}$/);
    assert.equal(out.report.cas.createdBlobShas.length, 3);
    assert.equal(out.report.cas.createdTreeShas.length, 3);
    assert.equal(out.report.cas.createdCasCommitShas.length, 2);
    assert.notEqual(out.report.cas.createdCasCommitShas[0], out.report.cas.createdCasCommitShas[1]);
    assert.ok(out.report.cas.winner === "A" || out.report.cas.winner === "B");
    assert.equal(out.report.guardCounters.mutationCount, 12);
    assert.ok(out.report.guardCounters.getCount > 0 && out.report.guardCounters.getCount <= MAX_GET_REQUESTS);
    assert.equal(out.report.guardCounters.workflowDispatchAttempts, 0);
    assert.equal(out.report.guardCounters.productionStateWrites, 0);
    assert.equal(out.report.guardCounters.forbiddenRequestsBlocked, 0);
    assert.equal(server.deleteCalls, 0);
    assert.ok(server.refs.has(FIXTURE_STATE_REF));
    // Verify 422 GET reuse: preflight (1) + root readback (1) + single 422 verify (1) + final readback (1) = 4 network GETs on fixture ref!
    assert.equal(server.fixtureRefGetCount, 4);

    const combinedText = `${out.summaryMarkdown}\n${JSON.stringify(out.report)}`;
    assert.equal(combinedText.includes("ghs_probe_secret_token_never_leak"), false);
    assert.equal(combinedText.includes("UNRELATED_REVIEW_BODY_DO_NOT_PRINT"), false);
    assert.equal(combinedText.includes(prodPolicyDigest), true);
    assert.equal(combinedText.includes(fixturePolicyDigest), true);
  }

  // 2. Pre-existing fixture ref -> stop immediately with 0 mutations and 0 DELETE calls!
  {
    const server = createSimulatedGitHubServer({ fixtureInitiallyExists: true });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "fixture-ref-already-exists");
    assert.equal(out.report.cas.finalFixtureState, "exists");
    assert.match(out.report.cas.finalRefSha, /^[0-9a-f]{40}$/);
    assert.equal(out.report.guardCounters.mutationCount, 0);
    assert.equal(server.deleteCalls, 0);
  }

  // 3. Incomplete pagination in read probe -> fail closed with 0 mutations.
  {
    const server = createSimulatedGitHubServer({ incompleteReviews: true });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "read-permission-probe-failed");
    assert.equal(out.report.guardCounters.mutationCount, 0);
  }
});

test("runDispatchProbe enforces shared mutation budget, shared absolute deadline, uncertain-response halt without retry, and rejects broken atomicity", async () => {
  const trustedOk = () => ({ ok: true, headSha: SOURCE_SHA, policy: prodPolicy, policyDigest: prodPolicyDigest, workflowCancelInProgressFalse: true });

  // 1. Shared mutation cap across concurrent CAS A & B halts without exceeding cap and collects both outcomes.
  {
    const server = createSimulatedGitHubServer();
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      maxMutationRequests: 10,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-outcome-uncertain");
    assert.ok(out.report.guardCounters.mutationCount <= 10);
    assert.equal(out.report.guardCounters.mutationsHalted, true);
    assert.ok(out.report.cas.candidateA && out.report.cas.candidateB);
  }

  // 2. Shared absolute deadline expires during concurrent CAS -> halts mutations, collects both outcomes, no retry.
  {
    let clock = Date.parse("2026-12-11T00:00:00Z");
    const server = createSimulatedGitHubServer({
      onMutation: () => { clock += 15_000; },
    });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      operationalBudgetMs: 95_000,
      clockMs: () => clock,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-outcome-uncertain");
    assert.equal(out.report.guardCounters.mutationsHalted, true);
    assert.ok(out.report.guardCounters.mutationCount < MAX_MUTATION_REQUESTS);
  }

  // 3. HTTP 409, HTTP 500, malformed 200, AND unadvanced 422 on PATCH ref -> ALL latch halt with 0 retries!
  for (const patchMode of ["patch-409", "patch-500", "patch-200-malformed", "patch-422-unadvanced"]) {
    const server = createSimulatedGitHubServer({ patchMode });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1, patchMode);
    assert.equal(out.report.code, "cas-outcome-uncertain", patchMode);
    assert.ok(server.patchCount <= 2, `${patchMode}: never auto-retry PATCH`);
    assert.equal(out.report.guardCounters.mutationsHalted, true, `${patchMode}: must latch halt`);
    assert.equal(server.deleteCalls, 0, patchMode);
  }

  // 4. Deterministic staggered sibling on 500 -> patchCount === 1 and both outcomes collected.
  {
    let seenCommits = 0;
    const server = createSimulatedGitHubServer({
      patchMode: "patch-500",
      onMutation: async ({ method, path }) => {
        if (method === "POST" && path.endsWith("/git/commits")) {
          seenCommits += 1;
          if (seenCommits === 3) await new Promise(r => setTimeout(r, 25));
        }
      },
    });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-outcome-uncertain");
    assert.equal(out.report.guardCounters.mutationsHalted, true);
    assert.equal(server.patchCount, 1);
    assert.ok(out.report.cas.candidateA && out.report.cas.candidateB);
  }

  // 5. Both concurrent CAS succeeding -> FAIL as atomicity violation!
  {
    const server = createSimulatedGitHubServer({ patchMode: "both-succeed" });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-atomicity-violation-both-succeeded");
  }
});

test("P1-A: real timers and abort-aware streams enforce effective deadline and byte cap through GET/mutation bodies and post-write parent reads", async () => {
  const trustedOk = () => ({ ok: true, headSha: SOURCE_SHA, policy: prodPolicy, policyDigest: prodPolicyDigest, workflowCancelInProgressFalse: true });

  // 1. Delayed headers on GET aborted by real timer.
  {
    let headerAbortObserved = false;
    const server = createSimulatedGitHubServer({
      onGet: ({ path, signal }) => {
        if (path === `${REPO_PREFIX}/pulls/${READ_PROBE_PR}`) {
          return new Promise((_, reject) => {
            signal?.addEventListener("abort", () => {
              headerAbortObserved = true;
              reject(signal.reason ?? new Error("aborted"));
            }, { once: true });
          });
        }
        return null;
      },
    });
    const start = Date.now();
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      operationalBudgetMs: 80,
      perRequestTimeoutMs: 500,
      writeSummary: () => {},
    });
    const elapsed = Date.now() - start;
    assert.equal(out.exitCode, 1);
    assert.match(out.report.code, /^read-probe-failed:/);
    assert.equal(headerAbortObserved, true);
    assert.ok(elapsed < 1000, `Expected prompt abort, took ${elapsed}ms`);
  }

  // 2. Stalled response body stream on GET (headers return 200 immediately, body never finishes) -> underlying signal aborts & stream cancels!
  {
    let bodyAbortObserved = false;
    let streamCancelled = false;
    const server = createSimulatedGitHubServer({
      onGet: ({ path, signal, reqId }) => {
        if (path === `${REPO_PREFIX}/pulls/${READ_PROBE_PR}`) {
          signal?.addEventListener("abort", () => { bodyAbortObserved = true; }, { once: true });
          const stalledStream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("{\"number\":"));
            },
            cancel() {
              streamCancelled = true;
            },
          });
          return makeStreamingResponse(200, stalledStream, { "x-github-request-id": reqId });
        }
        return null;
      },
    });
    const start = Date.now();
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      operationalBudgetMs: 90,
      perRequestTimeoutMs: 500,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.match(out.report.code, /^read-probe-failed:/);
    assert.equal(bodyAbortObserved, true, "Bound signal must stay active through GET body read");
    assert.equal(streamCancelled, true, "Stalled GET stream must be cancelled promptly");
    assert.ok(Date.now() - start < 1000);
  }

  // 3. Streaming response body byte overflow on GET AND mutation rejects without unbounded buffering.
  {
    let getOverflowAborted = false;
    let getOverflowCancelled = false;
    const server = createSimulatedGitHubServer({
      onGet: ({ path, signal, reqId }) => {
        if (path === `${REPO_PREFIX}/pulls/${READ_PROBE_PR}`) {
          signal?.addEventListener("abort", () => { getOverflowAborted = true; }, { once: true });
          let sent = 0;
          const bigStream = new ReadableStream({
            pull(controller) {
              sent += 1;
              controller.enqueue(new Uint8Array(256).fill(65));
              if (sent > 100) controller.close();
            },
            cancel() { getOverflowCancelled = true; },
          });
          return makeStreamingResponse(200, bigStream, { "x-github-request-id": reqId });
        }
        return null;
      },
    });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      maxGetResponseBytes: 512,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "read-probe-failed:response-body-limit-exceeded");
    assert.equal(getOverflowAborted, true);
    assert.equal(getOverflowCancelled, true);
  }

  {
    let mutOverflowAborted = false;
    const server = createSimulatedGitHubServer({
      onMutation: ({ method, path, signal, reqId }) => {
        if (method === "POST" && path.endsWith("/git/blobs")) {
          signal?.addEventListener("abort", () => { mutOverflowAborted = true; }, { once: true });
          const bigStream = new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(300).fill(66));
            },
          });
          return makeStreamingResponse(201, bigStream, { "x-github-request-id": reqId });
        }
        return null;
      },
    });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      maxMutationResponseBytes: 512,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "fixture-root-create-failed:response-body-limit-exceeded");
    assert.equal(mutOverflowAborted, true);
    assert.equal(out.report.guardCounters.mutationsHalted, true);
  }

  // 4. Final post-write parent-read (fetchCommitParents) stalls on body -> aborts via deadline and returns controlled failure report (NOT unhandled rejection!).
  {
    let parentReadAborted = false;
    let casDone = false;
    let postCasCommitGets = 0;
    const server = createSimulatedGitHubServer({
      onGet: ({ path, signal, reqId }) => {
        if (
          casDone &&
          path.startsWith(`${REPO_PREFIX}/git/commits/`) &&
          !path.endsWith(READ_PROBE_BASE_SHA) &&
          !path.endsWith(READ_PROBE_HEAD_SHA)
        ) {
          postCasCommitGets += 1;
          // 1st post-CAS commit GET is inside reconcileFinalFixtureState (readLedger); 2nd is direct fetchCommitParents!
          if (postCasCommitGets === 2) {
            signal?.addEventListener("abort", () => { parentReadAborted = true; }, { once: true });
            const stalled = new ReadableStream({
              start(controller) { controller.enqueue(new TextEncoder().encode("{\"sha\":")); },
            });
            return makeStreamingResponse(200, stalled, { "x-github-request-id": reqId });
          }
        }
        return null;
      },
      onMutation: ({ method, path }) => {
        if (method === "PATCH" && path.endsWith(`/git/refs/heads/${FIXTURE_STATE_BRANCH}`)) {
          casDone = true;
        }
        return null;
      },
    });
    const start = Date.now();
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      operationalBudgetMs: 250,
      perRequestTimeoutMs: 60,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.match(out.report.code, /^cas-sole-parent-read-failed:/);
    assert.equal(parentReadAborted, true);
    assert.match(out.report.cas.rootCommitSha, /^[0-9a-f]{40}$/);
    assert.ok(Date.now() - start < 1000);
  }

  // 5. Absolute deadline exceeded right at final completion check -> fails closed, never probe-passed.
  {
    let clock = Date.parse("2026-12-11T00:00:00Z");
    let finalParentChecks = 0;
    const server = createSimulatedGitHubServer({
      onGet: ({ path }) => {
        if (
          path.startsWith(`${REPO_PREFIX}/git/commits/`) &&
          !path.endsWith(READ_PROBE_BASE_SHA) &&
          !path.endsWith(READ_PROBE_HEAD_SHA)
        ) {
          finalParentChecks += 1;
          // Push clock past deadline during the very last sole-parent verification GET.
          if (finalParentChecks === 5) {
            clock += 200_000;
          }
        }
        return null;
      },
    });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      operationalBudgetMs: 90_000,
      clockMs: () => clock,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-sole-parent-read-failed:probe-deadline-exceeded");
  }
});

test("P1-B: unresolved 422 gates delayed sibling mutations and root-ref uncertainty reconciles via GET while preserving object SHAs", async () => {
  const trustedOk = () => ({ ok: true, headSha: SOURCE_SHA, policy: prodPolicy, policyDigest: prodPolicyDigest, workflowCancelInProgressFalse: true });

  // 1. Staggered sibling: Candidate A receives 422 while ref is still S (unadvanced); Candidate B is delayed in object creation
  //    and attempts next mutation DURING/AFTER A's 422 verification -> ZERO subsequent outgoing mutations, patchCount === 1, BOTH outcomes collected!
  {
    let seenCasTrees = 0;
    let mutationsAfterA422 = 0;
    let aHit422 = false;
    const server = createSimulatedGitHubServer({
      patchMode: "patch-422-unadvanced",
      onGet: async ({ path }) => {
        // Delay the 422 verification GET briefly so Candidate B definitely arrives at the gate while verification is in flight!
        if (aHit422 && path === `${REPO_PREFIX}/git/ref/heads/${FIXTURE_STATE_BRANCH}`) {
          await new Promise(r => setTimeout(r, 30));
        }
        return null;
      },
      onMutation: async ({ method, path }) => {
        if (aHit422) mutationsAfterA422 += 1;
        if (method === "POST" && path.endsWith("/git/trees")) {
          seenCasTrees += 1;
          // Delay Candidate B's tree creation (3rd tree: root + A + B) so A reaches PATCH 422 first,
          // and B tries POST /git/commits while A's 422 verification is pending!
          if (seenCasTrees === 3) {
            await new Promise(r => setTimeout(r, 15));
          }
        }
        if (method === "PATCH" && path.endsWith(`/git/refs/heads/${FIXTURE_STATE_BRANCH}`)) {
          aHit422 = true;
        }
        return null;
      },
    });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-outcome-uncertain");
    assert.equal(out.report.guardCounters.mutationsHalted, true);
    assert.equal(out.report.guardCounters.haltReason, "probe-ref-patch-422-unconfirmed");
    assert.equal(server.patchCount, 1, "Delayed sibling B must NEVER issue PATCH after A's unadvanced 422");
    assert.equal(mutationsAfterA422, 0, "Zero outgoing mutations allowed after A's unresolved 422");
    assert.ok(out.report.cas.candidateA?.uncertain && out.report.cas.candidateB?.uncertain);
  }

  // 2. Staggered sibling: Candidate A receives 422 and verification GET fails (HTTP 500); Candidate B is delayed -> ZERO subsequent outgoing mutations!
  {
    let seenCasCommits = 0;
    let aHit422 = false;
    let mutationsAfterA422 = 0;
    const server = createSimulatedGitHubServer({
      patchMode: "patch-422-unadvanced",
      patch422VerifyGetStatus: 500,
      onMutation: async ({ method, path }) => {
        if (aHit422) mutationsAfterA422 += 1;
        if (method === "POST" && path.endsWith("/git/commits")) {
          seenCasCommits += 1;
          if (seenCasCommits === 3) await new Promise(r => setTimeout(r, 20));
        }
        if (method === "PATCH" && path.endsWith(`/git/refs/heads/${FIXTURE_STATE_BRANCH}`)) {
          aHit422 = true;
        }
        return null;
      },
    });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-outcome-uncertain");
    assert.equal(out.report.guardCounters.mutationsHalted, true);
    assert.equal(server.patchCount, 1);
    assert.equal(mutationsAfterA422, 0);
    assert.ok(out.report.cas.candidateA?.uncertain && out.report.cas.candidateB?.uncertain);
  }

  // 2b. Staggered sibling with GET cap reached EXACTLY on 422 verification under a fixed test clock:
  //     must settle promptly (zero microtask spin / no hang), latch halt immediately, retain both outcomes,
  //     issue ZERO further outgoing mutations and ZERO retries.
  {
    let seenCasCommits = 0;
    let aHit422 = false;
    let mutationsAfterA422 = 0;
    const server = createSimulatedGitHubServer({
      patchMode: "patch-422-unadvanced",
      onMutation: async ({ method, path }) => {
        if (aHit422) mutationsAfterA422 += 1;
        if (method === "POST" && path.endsWith("/git/commits")) {
          seenCasCommits += 1;
          // Delay Candidate B so Candidate A reaches PATCH 422 first and exhausts GET cap on 422 verify,
          // then Candidate B attempts PATCH and must promptly observe latched halt without spinning.
          if (seenCasCommits === 3) await new Promise(r => setTimeout(r, 20));
        }
        if (method === "PATCH" && path.endsWith(`/git/refs/heads/${FIXTURE_STATE_BRANCH}`)) {
          aHit422 = true;
        }
        return null;
      },
    });
    const start = Date.now();
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      maxGetRequests: 19, // Exact GETs consumed up to CAS start; 20th GET is A's 422 verification!
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"), // Fixed clock: would loop forever if gate were never cleared!
      writeSummary: () => {},
    });
    const elapsedMs = Date.now() - start;
    assert.ok(elapsedMs < 1000, `Expected prompt settlement on exhausted 422 GET budget, took ${elapsedMs}ms`);
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-outcome-uncertain");
    assert.equal(out.report.guardCounters.mutationsHalted, true);
    assert.equal(out.report.guardCounters.haltReason, "probe-ref-patch-422-verify-budget-exhausted");
    assert.equal(out.report.guardCounters.getCount, 19);
    assert.equal(server.patchCount, 1);
    assert.equal(mutationsAfterA422, 0);
    assert.equal(server.deleteCalls, 0);
    assert.ok(out.report.cas.candidateA?.uncertain && out.report.cas.candidateB?.uncertain);
    assert.equal(out.report.cas.finalFixtureState, "unknown");
    assert.ok(out.report.cas.finalReadError);
    assert.ok(out.report.requestLog.some(e => e.decision === "uncertain:verify-422-get-budget-exceeded"));
    assert.ok(out.report.requestLog.some(e => e.decision === "blocked:probe-get-budget-exceeded"));
  }

  // 3. Root-ref creation uncertainty preserves all observed root object SHAs and performs bounded read-only GET reconciliation (no retry/DELETE).
  for (const [failureMode, expectedState] of [
    ["500-created", "exists"],
    ["500-not-created", "not-found-404"],
    ["500-reconcile-fails", "unknown"],
  ]) {
    const server = createSimulatedGitHubServer({ rootRefCreateFailure: failureMode });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1, failureMode);
    assert.equal(out.report.code, "fixture-root-create-failed:http-status-500", failureMode);
    assert.equal(out.report.guardCounters.mutationsHalted, true, failureMode);
    assert.equal(out.report.guardCounters.mutationCount, 4, `${failureMode}: no retry after root-ref 500`);
    assert.equal(server.deleteCalls, 0, failureMode);
    // Observed root blob/tree/commit SHAs and ledger hash MUST be preserved for recovery!
    assert.match(out.report.cas.rootBlobSha, /^[0-9a-f]{40}$/, failureMode);
    assert.match(out.report.cas.rootTreeSha, /^[0-9a-f]{40}$/, failureMode);
    assert.match(out.report.cas.rootCommitSha, /^[0-9a-f]{40}$/, failureMode);
    assert.match(out.report.cas.rootLedgerSha256, /^[0-9a-f]{64}$/, failureMode);
    assert.equal(out.report.cas.finalFixtureState, expectedState, failureMode);
    if (expectedState === "exists") {
      assert.equal(out.report.cas.finalRefSha, out.report.cas.rootCommitSha);
      assert.equal(out.report.cas.finalLedgerSha256, out.report.cas.rootLedgerSha256);
    } else if (expectedState === "unknown") {
      assert.ok(out.report.cas.finalReadError, "unknown reconciliation state must record safe error code");
    }
    // Request log preserves status and request IDs.
    assert.ok(out.report.requestLog.some(e => e.method === "POST" && e.status === 500 && e.requestId?.startsWith("REQ-")));
  }
});

test("P2: complete read permission coverage, root zero-parents, distinct candidate SHAs, and strict input/URL sanitization", async () => {
  const trustedOk = () => ({ ok: true, headSha: SOURCE_SHA, policy: prodPolicy, policyDigest: prodPolicyDigest, workflowCancelInProgressFalse: true });

  // 1. Happy path verifies ancestryCompare, immutableTreeDiff, and workflowRunsList read probes.
  {
    const server = createSimulatedGitHubServer();
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 0);
    assert.equal(out.report.readProbes.ancestryCompare.ok, true);
    assert.equal(out.report.readProbes.immutableTreeDiff.ok, true);
    assert.equal(out.report.readProbes.workflowRunsList.ok, true);
  }

  // 2. Ancestry behind, truncated recursive tree, or incomplete workflow runs pagination -> fail closed with 0 mutations.
  for (const [label, serverOpts, probeKey] of [
    ["ancestryBehind", { ancestryBehind: true }, "ancestryCompare"],
    ["truncatedTree", { truncatedTree: true }, "immutableTreeDiff"],
    ["workflowRunsIncomplete", { workflowRunsIncomplete: true }, "workflowRunsList"],
  ]) {
    const server = createSimulatedGitHubServer(serverOpts);
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1, label);
    assert.equal(out.report.code, "read-permission-probe-failed", label);
    assert.equal(out.report.readProbes[probeKey].ok, false, label);
    assert.equal(out.report.guardCounters.mutationCount, 0, label);
  }

  // 3. Root commit S returning non-empty parents via GET -> rejected as fixture-root-not-orphan.
  {
    const server = createSimulatedGitHubServer({ rootParentsOverride: [SOURCE_SHA] });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "fixture-root-not-orphan");
    assert.equal(out.report.cas.rootZeroParentsVerified, false);
    assert.equal(out.report.guardCounters.mutationCount, 4);
  }

  // 4. Non-distinct candidate commit SHAs -> rejected as cas-candidate-commits-not-distinct.
  {
    const server = createSimulatedGitHubServer({ duplicateCasCommitSha: true });
    const out = await runDispatchProbe({
      env: makeProbeEnv(),
      repoRoot: REPO_ROOT,
      fetchImpl: server.fetchImpl,
      verifyCheckout: trustedOk,
      clockMs: () => Date.parse("2026-12-11T00:00:00Z"),
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-candidate-commits-not-distinct");
  }

  // 5. Malformed EXPECTED_SOURCE_SHA / GITHUB_WORKFLOW_SHA with sentinel MUST NOT echo into JSON report or summary!
  {
    const sentinelSource = "SENTINEL_BAD_SOURCE_INPUT_XYZ987";
    const sentinelWorkflow = "SENTINEL_BAD_WORKFLOW_SHA_UVW654";
    const out = await runDispatchProbe({
      env: makeProbeEnv({
        EXPECTED_SOURCE_SHA: sentinelSource,
        GITHUB_WORKFLOW_SHA: sentinelWorkflow,
      }),
      repoRoot: REPO_ROOT,
      verifyCheckout: trustedOk,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.expectedSourceSha, null);
    assert.equal(out.report.workflowSha, null);
    const combined = `${out.summaryMarkdown}\n${JSON.stringify(out.report)}`;
    assert.equal(combined.includes(sentinelSource), false);
    assert.equal(combined.includes(sentinelWorkflow), false);
    assert.match(out.summaryMarkdown, /Trusted source SHA \| `unknown`/);
  }

  // 6. Blocked URLs, queries, and unknown HTTP methods with sentinels MUST record controlled labels only!
  {
    const sentinelUrl = "SENTINEL_EVIL_URL_SECRET_111";
    const sentinelQuery = "SENTINEL_EVIL_QUERY_222";
    const sentinelMethod = "SENTINEL_METHOD_333";
    const g = createGuardedProbeFetch({
      productionPolicy: prodPolicy,
      fixturePolicy,
      fetchImpl: createSimulatedGitHubServer().fetchImpl,
      deadlineMs: Date.now() + 60_000,
    });
    await assert.rejects(() => g.guardedFetch(`https://evil.example/${sentinelUrl}?q=${sentinelQuery}`, { method: "GET" }));
    await assert.rejects(() => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/issues?q=${sentinelQuery}`, { method: "GET" }));
    await assert.rejects(() => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, { method: sentinelMethod }));
    const snapJson = JSON.stringify(g.getSnapshot());
    assert.equal(snapJson.includes(sentinelUrl), false);
    assert.equal(snapJson.includes(sentinelQuery), false);
    assert.equal(snapJson.includes(sentinelMethod), false);
    assert.ok(g.getSnapshot().auditLog.every(e => e.path.startsWith("<blocked:")));
  }
});
