use krill_core::git::github_repo;

#[test]
fn github_repo_parses_common_urls() {
    for url in [
        "https://github.com/o/r.git",
        "https://github.com/o/r",
        "git@github.com:o/r",
        "git@github.com:o/r.git",
        "ssh://git@github.com/o/r.git",
    ] {
        assert_eq!(github_repo(url).as_deref(), Some("o/r"), "{url}");
    }
    for url in [
        "https://gitlab.com/o/r.git",
        "https://github.com.evil.example/o/r",
        "https://github.com/o",
        "/srv/git/r.git",
    ] {
        assert_eq!(github_repo(url), None, "{url}");
    }
}

#[cfg(unix)]
mod gh {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::time::Duration;

    use krill_core::git::{NewPr, pr_create, pr_view};
    use krill_protocol::errors::{BRANCH_NOT_PUSHED, GH_AUTH, UNSUPPORTED_FORGE};

    use super::super::Repo;

    const LIMIT: Duration = Duration::from_secs(10);
    const PLAIN: NewPr<'static> = NewPr {
        title: "t",
        body: "",
        base: None,
        draft: false,
    };

    /// A fake `gh` that records its arguments and answers like the real one.
    fn fake_gh(repo: &Repo, auth_ok: bool) -> PathBuf {
        let gh = repo.0.join("gh");
        let log = repo.0.join("gh-args");
        let created = repo.0.join("gh-created");
        let auth = i32::from(!auth_ok);
        let script = format!(
            r#"#!/bin/sh
echo "$@" >> '{log}'
case "$1 $2" in
  "auth status") exit {auth};;
  "pr create") touch '{created}'; echo https://github.com/o/r/pull/12;;
  "pr view")
    if [ -f '{created}' ]; then
      echo '{{"number":12,"url":"https://github.com/o/r/pull/12","state":"OPEN","title":"제목","isDraft":true,"baseRefName":"main","headRefName":"feat"}}'
    else
      echo 'no pull requests found for branch "feat"' >&2; exit 1
    fi;;
esac
"#,
            log = log.display(),
            created = created.display(),
        );
        fs::write(&gh, script).unwrap();
        fs::set_permissions(&gh, fs::Permissions::from_mode(0o755)).unwrap();
        gh
    }

    /// `origin` reads as a GitHub URL while pushes go to the local bare repository.
    fn github_repo_with_feat() -> Repo {
        let repo = Repo::with_origin();
        let bare = repo.0.join("origin.git");
        repo.git(&["remote", "set-url", "origin", "https://github.com/o/r.git"]);
        repo.git(&[
            "config",
            &format!("url.{}.insteadOf", bare.display()),
            "https://github.com/o/r.git",
        ]);
        repo.commit_file("a.txt", "a", "base");
        repo.git(&["push", "-q", "-u", "origin", "main"]);
        repo.git(&["switch", "-q", "-c", "feat"]);
        repo.commit_file("b.txt", "b", "feat");
        repo
    }

    #[test]
    fn pr_view_none_without_upstream() {
        let repo = github_repo_with_feat();
        let gh = fake_gh(&repo, true);
        assert_eq!(pr_view(&repo.path(), &gh).unwrap(), None);
    }

    #[test]
    fn pr_create_requires_pushed_branch() {
        let repo = github_repo_with_feat();
        let gh = fake_gh(&repo, true);
        let missing = pr_create(&repo.path(), &gh, &PLAIN, LIMIT).unwrap_err();
        assert_eq!(missing.code(), BRANCH_NOT_PUSHED);
        repo.git(&["push", "-q", "-u", "origin", "feat"]);
        repo.commit_file("c.txt", "c", "unpushed");
        let ahead = pr_create(&repo.path(), &gh, &PLAIN, LIMIT).unwrap_err();
        assert_eq!(ahead.code(), BRANCH_NOT_PUSHED);
    }

    #[test]
    fn pr_create_refuses_non_github_remote() {
        let repo = github_repo_with_feat();
        repo.git(&["push", "-q", "-u", "origin", "feat"]);
        repo.git(&["remote", "set-url", "origin", "https://gitlab.com/o/r.git"]);
        let gh = fake_gh(&repo, true);
        let error = pr_create(&repo.path(), &gh, &PLAIN, LIMIT).unwrap_err();
        assert_eq!(error.code(), UNSUPPORTED_FORGE);
    }

    #[test]
    fn pr_create_passes_repo_and_head() {
        let repo = github_repo_with_feat();
        repo.git(&["push", "-q", "-u", "origin", "feat"]);
        let gh = fake_gh(&repo, true);
        let pr = pr_create(
            &repo.path(),
            &gh,
            &NewPr {
                title: "제목",
                body: "본문",
                base: Some("main"),
                draft: true,
            },
            LIMIT,
        )
        .unwrap();
        assert_eq!((pr.number, pr.draft, pr.head.as_str()), (12, true, "feat"));
        let args = fs::read_to_string(repo.0.join("gh-args")).unwrap();
        assert!(
            args.contains(
                "pr create --repo o/r --head feat --title 제목 --body 본문 --base main --draft"
            ),
            "{args}"
        );
        assert_eq!(pr_view(&repo.path(), &gh).unwrap().unwrap().number, 12);
    }

    #[test]
    fn gh_auth_failure_maps_to_code() {
        let repo = github_repo_with_feat();
        repo.git(&["push", "-q", "-u", "origin", "feat"]);
        let gh = fake_gh(&repo, false);
        let error = pr_create(&repo.path(), &gh, &PLAIN, LIMIT).unwrap_err();
        assert_eq!(error.code(), GH_AUTH);
    }
}
