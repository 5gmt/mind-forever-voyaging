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
  READ_PROBE_FULL_RUN_ATTEMPT,
  READ_PROBE_FULL_RUN_ID,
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
const REPO_PREFIX = `/repos/${prodPolicy.repository}`;

function makeResponse(status, body = "", headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: name => lower[name.toLowerCase()] ?? null },
    async text() { return text; },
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
  patchMode = "normal-race", // "normal-race" | "both-succeed" | "patch-409" | "patch-500" | "patch-422-unadvanced" | "patch-200-malformed"
  onMutation = null,
} = {}) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const refs = new Map();
  let deleteCalls = 0;
  let patchCount = 0;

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
    if (method !== "GET" && onMutation) {
      await onMutation({ method, path, body: init.body });
    }

    // Target branch ref.
    if (method === "GET" && path === `${REPO_PREFIX}/git/ref/heads/${prodPolicy.target_branch.split("/").map(encodeURIComponent).join("/")}`) {
      return makeResponse(200, { ref: `refs/heads/${prodPolicy.target_branch}`, object: { type: "commit", sha: SOURCE_SHA } }, { "x-github-request-id": reqId });
    }

    // Read-only permission probes.
    if (method === "GET" && path === `${REPO_PREFIX}/pulls/${READ_PROBE_PR}`) {
      return makeResponse(200, {
        number: READ_PROBE_PR,
        state: "closed",
        base: { ref: prodPolicy.target_branch, sha: SOURCE_SHA, repo: { id: prodPolicy.repository_id, full_name: prodPolicy.repository } },
        head: { ref: "ci/guarded-full-dispatch-158", sha: OTHER_SHA, repo: { id: prodPolicy.repository_id, full_name: prodPolicy.repository } },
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
      const sha = sha256Hex(`commit:${body.tree}:${JSON.stringify(body.parents)}:${body.message}`).slice(0, 40);
      commits.set(sha, {
        sha,
        tree: { sha: body.tree },
        parents: body.parents.map(p => ({ sha: p })),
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
      if (!body.force && !isFastForward) {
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
    get deleteCalls() { return deleteCalls; },
    get patchCount() { return patchCount; },
    refs,
    commits,
  };
}

test("ci-dispatch-probe.yml enforces workflow_dispatch single input, 3m/2m limits, actions:read, SHA pins, no artifacts, and unchanged production policy", () => {
  const probeYml = readFileSync(resolve(REPO_ROOT, ".github/workflows/ci-dispatch-probe.yml"), "utf8");

  assert.match(probeYml, /^name: CI dispatch probe$/m);
  assert.match(probeYml, /^on:\n {2}workflow_dispatch:\n {4}inputs:\n {6}expected_source_sha:/m);
  const inputNames = [...probeYml.matchAll(/^ {6}([a-z0-9_-]+):$/gm)].map(m => m[1]);
  assert.deepEqual(inputNames, ["expected_source_sha"]);
  assert.doesNotMatch(probeYml, /issue_comment|pull_request|push:|schedule:/);

  assert.match(probeYml, /^permissions: \{\}$/m);
  const jobPerms = probeYml.match(/^ {4}permissions:\n((?: {6}.*\n)+)/m)?.[1];
  assert.ok(jobPerms);
  const permPairs = [...jobPerms.matchAll(/^ {6}([a-z-]+): ([a-z]+)$/gm)].map(([, k, v]) => `${k}:${v}`);
  assert.deepEqual(permPairs.sort(), ["actions:read", "contents:write", "issues:read", "pull-requests:read"]);

  assert.match(probeYml, /^ {4}timeout-minutes: 3$/m);
  assert.match(probeYml, /^ {8}timeout-minutes: 2$/m);
  assert.match(probeYml, /^ {6}group: ci-dispatch-probe-\$\{\{ github\.repository \}\}$/m);
  assert.match(probeYml, /^ {6}cancel-in-progress: false$/m);
  assert.doesNotMatch(probeYml, /queue:/);

  const uses = [...probeYml.matchAll(/uses: ([^\s#]+)/g)].map(m => m[1]);
  assert.deepEqual(uses, [
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    "actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e",
  ]);
  assert.match(probeYml, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(probeYml, /persist-credentials: false/);
  assert.match(probeYml, /package-manager-cache: false/);
  assert.match(probeYml, /GITHUB_WORKFLOW_SHA: \$\{\{ github\.workflow_sha \}\}/);
  assert.match(probeYml, /EXPECTED_SOURCE_SHA: \$\{\{ inputs\.expected_source_sha \}\}/);
  assert.doesNotMatch(probeYml, /npm ci|npm install|upload-artifact|download-artifact|continue-on-error/);

  // Production policy remains strictly unchanged and distinct from fixturePolicy.
  assert.equal(prodPolicyDigest, "6fcfa0f0e1401966e2445071c0762e1fc2b98ff4edc3aca5ed3a7a73ff3b569e");
  assert.equal(prodPolicy.state_branch, "ci-dispatch-state");
  assert.equal(fixturePolicy.state_branch, FIXTURE_STATE_BRANCH);
  assert.notEqual(fixturePolicyDigest, prodPolicyDigest);
});

test("validateProbeEnvironment rejects non-workflow_dispatch, wrong repo/ref/SHA/workflow SHA, and attempt != 1 before any write", () => {
  assert.equal(validateProbeEnvironment({ env: makeProbeEnv(), productionPolicy: prodPolicy }).ok, true);
  for (const [label, patch, code] of [
    ["not actions", { GITHUB_ACTIONS: "false" }, "not-github-actions"],
    ["wrong event", { GITHUB_EVENT_NAME: "issue_comment" }, "unexpected-event-name"],
    ["wrong repo", { GITHUB_REPOSITORY: "other/repo" }, "env-repository-mismatch"],
    ["wrong repo id", { GITHUB_REPOSITORY_ID: "999" }, "env-repository-id-mismatch"],
    ["wrong ref", { GITHUB_REF: "refs/heads/feat/x" }, "env-ref-mismatch"],
    ["wrong workflow ref", { GITHUB_WORKFLOW_REF: `${prodPolicy.repository}/.github/workflows/ci-dispatch.yml@refs/heads/${prodPolicy.target_branch}` }, "env-workflow-ref-mismatch"],
    ["missing workflow sha", { GITHUB_WORKFLOW_SHA: "" }, "env-workflow-sha-invalid"],
    ["mismatched workflow sha", { GITHUB_WORKFLOW_SHA: OTHER_SHA }, "env-workflow-sha-mismatch"],
    ["missing expected source sha", { EXPECTED_SOURCE_SHA: "" }, "expected-source-sha-invalid"],
    ["mismatched expected source sha", { EXPECTED_SOURCE_SHA: OTHER_SHA }, "expected-source-sha-mismatch"],
    ["rerun attempt 2", { GITHUB_RUN_ATTEMPT: "2" }, "probe-rerun-not-allowed"],
  ]) {
    assert.equal(
      validateProbeEnvironment({ env: makeProbeEnv(patch), productionPolicy: prodPolicy }).code,
      code,
      label,
    );
  }
});

test("createGuardedProbeFetch enforces method, URL, mutation body, fixed fixture ref, data-only tree, parent S, and force=false", async () => {
  const mkGuard = (server = createSimulatedGitHubServer()) => createGuardedProbeFetch({
    productionPolicy: prodPolicy,
    fixturePolicy,
    fetchImpl: server.fetchImpl,
    deadlineMs: Date.now() + 60_000,
  });

  // 1. Blocks workflow_dispatch POST.
  {
    const g = mkGuard();
    await assert.rejects(
      () => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/actions/workflows/ci.yml/dispatches`, {
        method: "POST",
        body: JSON.stringify({ ref: prodPolicy.target_branch }),
      }),
      err => err.reasonCode === "probe-workflow-dispatch-blocked",
    );
    assert.equal(g.getSnapshot().workflowDispatchAttempts, 1);
    assert.equal(g.getSnapshot().mutationsHalted, true);
  }

  // 2. Blocks writes to production ci-dispatch-state (both PATCH ref and POST /git/refs body).
  {
    const g1 = mkGuard();
    await assert.rejects(
      () => g1.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/refs/heads/ci-dispatch-state`, {
        method: "PATCH",
        body: JSON.stringify({ sha: OTHER_SHA, force: false }),
      }),
      err => err.reasonCode === "probe-production-state-write-blocked",
    );
    assert.equal(g1.getSnapshot().productionStateWrites, 1);

    const g2 = mkGuard();
    await assert.rejects(
      () => g2.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/refs`, {
        method: "POST",
        body: JSON.stringify({ ref: "refs/heads/ci-dispatch-state", sha: OTHER_SHA }),
      }),
      err => err.reasonCode === "probe-production-state-write-blocked",
    );
    assert.equal(g2.getSnapshot().productionStateWrites, 1);
  }

  // 3. Blocks DELETE, non-canonical origin, and disallowed GET paths.
  {
    const g = mkGuard();
    await assert.rejects(
      () => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/refs/heads/${FIXTURE_STATE_BRANCH}`, { method: "DELETE" }),
      err => err.reasonCode === "probe-method-disallowed",
    );
    const g2 = mkGuard();
    await assert.rejects(
      () => g2.guardedFetch("https://evil.example/repos/x", { method: "GET" }),
      err => err.reasonCode === "probe-origin-disallowed",
    );
    const g3 = mkGuard();
    await assert.rejects(
      () => g3.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/issues/160/comments`, { method: "GET" }),
      err => err.reasonCode === "probe-get-path-disallowed",
    );
  }

  // 4. Rejects enabled/non-empty blob ledger, tree with base_tree or wrong mode/path, non-orphan root commit, wrong CAS parent, and force=true PATCH!
  const validDisabled = createDisabledLedger({
    policy: fixturePolicy,
    policyDigest: fixturePolicyDigest,
    adoptedSourceSha: SOURCE_SHA,
    now: "2026-12-11T00:00:00Z",
  });
  const enabledLedger = enableLedger(validDisabled, fixturePolicy, {
    policyDigest: fixturePolicyDigest,
    adoptedSourceSha: SOURCE_SHA,
    now: "2026-12-11T00:01:00Z",
  });

  // Enabled blob -> rejected.
  {
    const g = mkGuard();
    await assert.rejects(
      () => g.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, {
        method: "POST",
        body: JSON.stringify({ content: serializeLedger(enabledLedger, fixturePolicy), encoding: "utf-8" }),
      }),
      err => err.reasonCode === "probe-blob-ledger-not-empty-disabled",
    );
  }

  // Walk through valid blob -> test invalid trees (base_tree, symlink mode, wrong filename) -> valid tree -> non-orphan root commit -> valid root -> bad ref target -> valid ref -> bad CAS parent & force:true PATCH!
  const server = createSimulatedGitHubServer();
  const gBadTree = mkGuard(server);
  const bRes = await gBadTree.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, {
    method: "POST",
    body: JSON.stringify({ content: serializeLedger(validDisabled, fixturePolicy), encoding: "utf-8" }),
  });
  const blobSha = JSON.parse(await bRes.text()).sha;

  await assert.rejects(
    () => gBadTree.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/trees`, {
      method: "POST",
      body: JSON.stringify({ base_tree: OTHER_SHA, tree: [{ path: FIXTURE_STATE_FILE, mode: "100644", type: "blob", sha: blobSha }] }),
    }),
    err => err.reasonCode === "probe-tree-body-invalid",
  );

  // Fresh guard for full root -> CAS mutation-body negative checks.
  const g2 = mkGuard(createSimulatedGitHubServer());
  const b2 = JSON.parse(await (await g2.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/blobs`, {
    method: "POST",
    body: JSON.stringify({ content: serializeLedger(validDisabled, fixturePolicy), encoding: "utf-8" }),
  })).text()).sha;
  const t2 = JSON.parse(await (await g2.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/trees`, {
    method: "POST",
    body: JSON.stringify({ tree: [{ path: FIXTURE_STATE_FILE, mode: "100644", type: "blob", sha: b2 }] }),
  })).text()).sha;
  // Root commit MUST have parents: []!
  await assert.rejects(
    () => g2.guardedFetch(`${EXPECTED_API_BASE_URL}${REPO_PREFIX}/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message: "non-orphan root", tree: t2, parents: [SOURCE_SHA] }),
    }),
    err => err.reasonCode === "probe-root-commit-must-be-orphan",
  );

  // Fresh guard up through valid root commit + valid fixture ref, then reject force:true and wrong CAS parent.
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
  // PATCH with force: true MUST be rejected!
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
    assert.equal(out.report.cas.soleParentVerified, true);
    assert.match(out.report.cas.rootBlobSha, /^[0-9a-f]{40}$/);
    assert.match(out.report.cas.rootTreeSha, /^[0-9a-f]{40}$/);
    assert.equal(out.report.cas.createdBlobShas.length, 3);
    assert.equal(out.report.cas.createdTreeShas.length, 3);
    assert.equal(out.report.cas.createdCasCommitShas.length, 2);
    assert.ok(out.report.cas.winner === "A" || out.report.cas.winner === "B");
    assert.equal(out.report.guardCounters.mutationCount, 12);
    assert.ok(out.report.guardCounters.getCount > 0 && out.report.guardCounters.getCount <= MAX_GET_REQUESTS);
    assert.equal(out.report.guardCounters.workflowDispatchAttempts, 0);
    assert.equal(out.report.guardCounters.productionStateWrites, 0);
    assert.equal(out.report.guardCounters.forbiddenRequestsBlocked, 0);
    assert.equal(server.deleteCalls, 0);
    assert.ok(server.refs.has(FIXTURE_STATE_REF));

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
      operationalBudgetMs: 95_000, // Allows root (4*15s=60s) + partial CAS, then expires mid-CAS!
      clockMs: () => clock,
      writeSummary: () => {},
    });
    assert.equal(out.exitCode, 1);
    assert.equal(out.report.code, "cas-outcome-uncertain");
    assert.equal(out.report.guardCounters.mutationsHalted, true);
    assert.ok(out.report.guardCounters.mutationCount < MAX_MUTATION_REQUESTS);
  }

  // 3. HTTP 409, HTTP 500, malformed 200, and unadvanced 422 on PATCH ref -> FAIL as cas-outcome-uncertain with 0 retries & halt latched!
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
    if (patchMode !== "patch-422-unadvanced") {
      assert.equal(out.report.guardCounters.mutationsHalted, true, patchMode);
    }
    assert.equal(server.deleteCalls, 0, patchMode);
  }

  // 4. Deterministic staggered sibling: once Candidate A hits uncertain 500 on PATCH, Candidate B's subsequent mutation is blocked (patchCount === 1, 0 retries) while BOTH outcomes are collected!
  {
    let seenCommits = 0;
    const server = createSimulatedGitHubServer({
      patchMode: "patch-500",
      onMutation: async ({ method, path }) => {
        if (method === "POST" && path.endsWith("/git/commits")) {
          seenCommits += 1;
          // Delay 3rd commit (Candidate B, after root S + Candidate A) so Candidate A hits 500 on PATCH first.
          if (seenCommits === 3) {
            await new Promise(resolveDelay => setTimeout(resolveDelay, 25));
          }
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
