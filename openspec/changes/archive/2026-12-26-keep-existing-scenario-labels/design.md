## Context

The final check already compares claims with an earlier commit in follow-up rounds (`existingClaimsAt`), and the build loop does the same per file with the round's starting commit.

## Decisions

- One function, `withoutExistingClaims`, serves both checks. The baseline is the run's base commit for plan tasks and the final check, and in a follow-up round also the branch as the round found it.
- The comparison is per file. A claim copied into another file is new there.
- Resolving a merge is unchanged: it checks no claims.

## Risks

- A renamed test file counts its claims as added. The failure names the file, as today.
- An outdated claim can stay after its requirement is removed. The tester is told to remove it, and the reviewer sees the diff.
