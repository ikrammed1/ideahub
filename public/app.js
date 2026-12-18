"use strict";

let currentUser = null;
let ideas = [];
let selectedIdeaId = null;

async function apiRequest(url, options = {}) {
  const requestOptions = {
    method: options.method || "GET",
    credentials: "same-origin",
    headers: {}
  };

  if (options.body !== undefined) {
    requestOptions.headers["Content-Type"] = "application/json";
    requestOptions.body = JSON.stringify(options.body);
  }

  const response = await fetch(url, requestOptions);
  const contentType = response.headers.get("content-type") || "";
  const result = contentType.includes("application/json")
    ? await response.json()
    : {};

  if (!response.ok) {
    throw new Error(
      result.message || `Request failed with status ${response.status}.`
    );
  }

  return result;
}

function showNotice(message = "", isError = false) {
  const notice = document.getElementById("appNotice");
  notice.textContent = message;
  notice.hidden = !message;

  if (isError) {
    notice.dataset.error = "true";
  } else {
    delete notice.dataset.error;
  }
}

async function safely(action, messageId) {
  showNotice();

  if (messageId) {
    const message = document.getElementById(messageId);
    if (message) message.textContent = "";
  }

  try {
    await action();
  } catch (error) {
    if (messageId) {
      const message = document.getElementById(messageId);
      if (message) message.textContent = error.message;
    }

    showNotice(error.message, true);
  }
}

async function loadIdeas() {
  const result = await apiRequest("/api/ideas");
  ideas = result.ideas;
}

async function reloadAndRender() {
  await loadIdeas();
  renderVisiblePage();
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatDate(dateString) {
  if (!dateString) return "Not published";

  const date = new Date(dateString);
  return Number.isNaN(date.getTime())
    ? "Unknown date"
    : date.toLocaleDateString();
}

function getIdeaById(id) {
  return ideas.find(idea => String(idea.id) === String(id));
}

function getPublicIdeas() {
  return ideas.filter(idea => idea.status === "approved");
}

function showPage(pageName) {
  const protectedPages = {
    "my-ideas": "member",
    "propose": "member",
    "profile": "member",
    "admin": "admin"
  };

  if (protectedPages[pageName] === "member" && !currentUser) {
    pageName = "login";
    showNotice("Please log in to continue.", true);
  }

  if (
    protectedPages[pageName] === "admin" &&
    currentUser?.role !== "admin"
  ) {
    pageName = currentUser ? "feed" : "login";
    showNotice("Administrator access is required.", true);
  }

  document.querySelectorAll("[data-page-section]")
    .forEach(section => {
      section.hidden = section.id !== `page-${pageName}`;
    });

  renderPage(pageName);
  updateNavigation();

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

function renderPage(pageName) {
  if (pageName === "feed") renderFeed();
  if (pageName === "my-ideas") renderMyIdeas();
  if (pageName === "profile") fillProfileForm();
  if (pageName === "admin") renderAdmin();
  if (pageName === "details") renderIdeaDetails();
}

function renderVisiblePage() {
  const visibleSection = document.querySelector(
    "[data-page-section]:not([hidden])"
  );
  const pageName = visibleSection?.id.replace("page-", "") || "feed";
  renderPage(pageName);
  updateNavigation();
}

function updateNavigation() {
  document.querySelectorAll("[data-guest]")
    .forEach(element => {
      element.hidden = Boolean(currentUser);
    });

  document.querySelectorAll("[data-member]")
    .forEach(element => {
      element.hidden = !currentUser;
    });

  document.querySelectorAll("[data-admin]")
    .forEach(element => {
      element.hidden = currentUser?.role !== "admin";
    });

  const activePage =
    document.querySelector("[data-page-section]:not([hidden])")
      ?.id.replace("page-", "") || "feed";

  document.querySelectorAll("nav [data-page]")
    .forEach(button => {
      const isActive =
        button.dataset.page === activePage ||
        (activePage === "details" && button.dataset.page === "feed");

      if (isActive) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    });

  const sessionInfo = document.getElementById("sessionInfo");
  sessionInfo.textContent = currentUser
    ? `Logged in as ${currentUser.username} (${currentUser.role}).`
    : "You are browsing as a visitor.";
}

function createIdeaCard(idea) {
  const voteCount = idea.votes.length;
  const hasVoted = Boolean(
    currentUser &&
    idea.votes.includes(String(currentUser.id))
  );

  return `
    <article>
      ${idea.isFeatured ? "<p>FEATURED IDEA</p>" : ""}
      <h3>${escapeHTML(idea.title)}</h3>
      <p>${escapeHTML(idea.description)}</p>
      <p>Category: ${escapeHTML(idea.category)}</p>
      <p>By: ${escapeHTML(idea.author?.username || "Unknown")}</p>
      <p>Published: ${formatDate(idea.publishedAt)}</p>
      <p>Votes: ${voteCount} | Comments: ${idea.comments.length}</p>
      <button type="button" data-open-idea="${idea.id}">
        View details
      </button>
      <button type="button" data-vote-idea="${idea.id}">
        ${hasVoted ? "Withdraw vote" : "Vote"}
      </button>
    </article>
    <hr>
  `;
}

function renderFeed() {
  const searchTerm = document.getElementById("searchInput")
    .value.trim().toLowerCase();
  const category = document.getElementById("categoryFilter").value;
  const sortBy = document.getElementById("sortSelect").value;

  const matchingIdeas = getPublicIdeas()
    .filter(idea => {
      const matchesSearch =
        idea.title.toLowerCase().includes(searchTerm) ||
        idea.description.toLowerCase().includes(searchTerm);
      const matchesCategory =
        category === "all" || idea.category === category;

      return matchesSearch && matchesCategory;
    })
    .sort((a, b) => {
      if (a.isFeatured !== b.isFeatured) {
        return Number(b.isFeatured) - Number(a.isFeatured);
      }

      if (sortBy === "popular") {
        return b.votes.length - a.votes.length;
      }

      return new Date(b.publishedAt) - new Date(a.publishedAt);
    });

  const featured = matchingIdeas.filter(idea => idea.isFeatured);

  document.getElementById("featuredIdeas").innerHTML =
    featured.length
      ? `<h3>Featured ideas</h3>${featured.map(createIdeaCard).join("")}`
      : "";

  document.getElementById("ideasFeed").innerHTML =
    matchingIdeas
      .filter(idea => !idea.isFeatured)
      .map(createIdeaCard)
      .join("");

  document.getElementById("emptyFeedMessage").hidden =
    matchingIdeas.length > 0;
}

function renderIdeaDetails() {
  const idea = getIdeaById(selectedIdeaId);
  const container = document.getElementById("ideaDetails");

  if (!idea || idea.status !== "approved") {
    container.innerHTML = "<p>This idea is not available.</p>";
    return;
  }

  const hasVoted = Boolean(
    currentUser &&
    idea.votes.includes(String(currentUser.id))
  );

  const commentsHTML = idea.comments.map(comment => `
    <article>
      <p><strong>${escapeHTML(comment.author?.username || "Unknown")}</strong></p>
      <p>${escapeHTML(comment.content)}</p>
      <p>${formatDate(comment.createdAt)}</p>
      ${
        currentUser?.role === "admin"
          ? `<button type="button"
               data-delete-comment="${comment.id}"
               data-idea-id="${idea.id}">Delete comment</button>`
          : ""
      }
    </article>
    <hr>
  `).join("");

  container.innerHTML = `
    <h2>${escapeHTML(idea.title)}</h2>
    <p>${escapeHTML(idea.description)}</p>
    <p>Category: ${escapeHTML(idea.category)}</p>
    <p>Author: ${escapeHTML(idea.author?.username || "Unknown")}</p>
    <p>Published: ${formatDate(idea.publishedAt)}</p>
    <p>Votes: ${idea.votes.length}</p>
    <button type="button" data-vote-idea="${idea.id}">
      ${hasVoted ? "Withdraw vote" : "Vote"}
    </button>
    <h3>Discussion</h3>
    ${commentsHTML || "<p>No comments yet.</p>"}
    <form id="commentForm">
      <label for="commentText">Write a comment</label>
      <textarea id="commentText" rows="3" maxlength="3000" required></textarea>
      <button type="submit">Post comment</button>
    </form>
    <p id="commentMessage" role="status"></p>
  `;
}

function renderMyIdeas() {
  const myIdeas = ideas.filter(
    idea => String(idea.userId) === String(currentUser?.id)
  );

  document.getElementById("myIdeasEmpty").hidden = myIdeas.length > 0;
  document.getElementById("myIdeasList").innerHTML =
    myIdeas.map(idea => `
      <article>
        <h3>${escapeHTML(idea.title)}</h3>
        <p>Status: ${escapeHTML(idea.status)}</p>
        <p>Submitted: ${formatDate(idea.createdAt)}</p>
        <p>Votes: ${idea.votes.length} | Comments: ${idea.comments.length}</p>
        ${
          idea.status === "rejected"
            ? `<p>Rejection reason: ${escapeHTML(idea.rejectionReason)}</p>`
            : ""
        }
        ${
          idea.status !== "archived"
            ? `<button type="button" data-edit-idea="${idea.id}">Edit idea</button>`
            : ""
        }
        <button type="button" data-withdraw-idea="${idea.id}">
          Withdraw idea
        </button>
      </article>
      <hr>
    `).join("");
}

function fillProfileForm() {
  document.getElementById("profileFullName").value =
    currentUser?.fullName || "";
  document.getElementById("profileUsername").value =
    currentUser?.username || "";
  document.getElementById("profileBio").value =
    currentUser?.bio || "";
  document.getElementById("profileAvatar").value =
    currentUser?.avatarUrl || "";
}

function renderAdmin() {
  if (currentUser?.role !== "admin") return;

  const pendingIdeas = ideas.filter(idea => idea.status === "pending");
  document.getElementById("noPendingIdeas").hidden =
    pendingIdeas.length > 0;

  document.getElementById("pendingIdeas").innerHTML =
    pendingIdeas.map(idea => `
      <article>
        <h4>${escapeHTML(idea.title)}</h4>
        <p>${escapeHTML(idea.description)}</p>
        <p>Category: ${escapeHTML(idea.category)}</p>
        <p>Submitted by: ${escapeHTML(idea.author?.username || "Unknown")}</p>
        <button type="button" data-approve-idea="${idea.id}">Approve</button>
        <button type="button" data-reject-idea="${idea.id}">Reject</button>
      </article>
      <hr>
    `).join("");

  const manageableIdeas = ideas.filter(
    idea => idea.status === "approved" || idea.status === "archived"
  );

  document.getElementById("adminPublishedIdeas").innerHTML =
    manageableIdeas.map(idea => `
      <article>
        <h4>${escapeHTML(idea.title)}</h4>
        <p>Status: ${escapeHTML(idea.status)}</p>
        <p>Featured: ${idea.isFeatured ? "Yes" : "No"}</p>
        ${
          idea.status === "approved"
            ? `
              <button type="button" data-toggle-feature="${idea.id}">
                ${idea.isFeatured ? "Unpin" : "Pin"}
              </button>
              <button type="button" data-unpublish-idea="${idea.id}">
                Unpublish
              </button>
              <button type="button" data-archive-idea="${idea.id}">
                Archive
              </button>
            `
            : `<button type="button" data-restore-idea="${idea.id}">
                 Restore to pending
               </button>`
        }
      </article>
      <hr>
    `).join("");

  const comments = ideas.flatMap(idea =>
    idea.comments.map(comment => ({
      ...comment,
      ideaId: idea.id,
      ideaTitle: idea.title
    }))
  );

  document.getElementById("adminComments").innerHTML =
    comments.length
      ? comments.map(comment => `
          <article>
            <p>Idea: ${escapeHTML(comment.ideaTitle)}</p>
            <p>
              ${escapeHTML(comment.author?.username || "Unknown")}:
              ${escapeHTML(comment.content)}
            </p>
            <button type="button"
              data-delete-comment="${comment.id}"
              data-idea-id="${comment.ideaId}">
              Delete comment
            </button>
          </article>
          <hr>
        `).join("")
      : "<p>No comments to moderate.</p>";
}

async function toggleVote(ideaId) {
  if (!currentUser) {
    showPage("login");
    showNotice("Please log in to vote.", true);
    return;
  }

  await apiRequest(`/api/ideas/${encodeURIComponent(ideaId)}/votes`, {
    method: "POST"
  });
  await reloadAndRender();
}

async function editOwnIdea(ideaId) {
  const idea = getIdeaById(ideaId);

  if (!idea || String(idea.userId) !== String(currentUser?.id)) return;

  const title = prompt("Edit the idea title:", idea.title);
  if (title === null) return;

  const description = prompt("Edit the idea description:", idea.description);
  if (description === null) return;

  await apiRequest(`/api/ideas/${encodeURIComponent(ideaId)}`, {
    method: "PATCH",
    body: {
      title,
      description,
      category: idea.category
    }
  });
  await reloadAndRender();
  showNotice("Your edited idea was returned to review.");
}

async function withdrawOwnIdea(ideaId) {
  const idea = getIdeaById(ideaId);

  if (!idea || String(idea.userId) !== String(currentUser?.id)) return;
  if (!confirm("Withdraw this idea? This will also remove its votes and comments.")) {
    return;
  }

  await apiRequest(`/api/ideas/${encodeURIComponent(ideaId)}`, {
    method: "DELETE"
  });
  await reloadAndRender();
}

async function moderateIdea(ideaId, action, reason) {
  await apiRequest(`/api/admin/ideas/${encodeURIComponent(ideaId)}`, {
    method: "PATCH",
    body: { action, reason }
  });
  await reloadAndRender();
}

async function deleteComment(ideaId, commentId) {
  await apiRequest(
    `/api/admin/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" }
  );
  await reloadAndRender();
}

document.getElementById("signupForm")
  .addEventListener("submit", event => {
    event.preventDefault();

    void safely(async () => {
      const user = await apiRequest("/api/auth/signup", {
        method: "POST",
        body: {
          fullName: document.getElementById("signupName").value.trim(),
          username: document.getElementById("signupUsername").value.trim(),
          email: document.getElementById("signupEmail").value.trim(),
          password: document.getElementById("signupPassword").value
        }
      });

      currentUser = user.user;
      event.target.reset();
      await loadIdeas();
      updateNavigation();
      showPage("feed");
      showNotice(user.message);
    }, "signupMessage");
  });

document.getElementById("loginForm")
  .addEventListener("submit", event => {
    event.preventDefault();

    void safely(async () => {
      const result = await apiRequest("/api/auth/login", {
        method: "POST",
        body: {
          email: document.getElementById("loginEmail").value.trim(),
          password: document.getElementById("loginPassword").value
        }
      });

      currentUser = result.user;
      event.target.reset();
      await loadIdeas();
      updateNavigation();
      showPage("feed");
      showNotice(result.message);
    }, "loginMessage");
  });

document.getElementById("logoutButton")
  .addEventListener("click", () => {
    void safely(async () => {
      const result = await apiRequest("/api/auth/logout", {
        method: "POST"
      });

      currentUser = null;
      await loadIdeas();
      showPage("feed");
      showNotice(result.message);
    });
  });

document.getElementById("proposalForm")
  .addEventListener("submit", event => {
    event.preventDefault();

    void safely(async () => {
      const result = await apiRequest("/api/ideas", {
        method: "POST",
        body: {
          title: document.getElementById("ideaTitle").value.trim(),
          description: document.getElementById("ideaDescription").value.trim(),
          category: document.getElementById("ideaCategory").value
        }
      });

      event.target.reset();
      await reloadAndRender();
      document.getElementById("proposalMessage").textContent =
        result.message;
    }, "proposalMessage");
  });

document.getElementById("profileForm")
  .addEventListener("submit", event => {
    event.preventDefault();

    void safely(async () => {
      const result = await apiRequest("/api/auth/profile", {
        method: "PATCH",
        body: {
          fullName: document.getElementById("profileFullName").value.trim(),
          username: document.getElementById("profileUsername").value.trim(),
          bio: document.getElementById("profileBio").value.trim(),
          avatarUrl: document.getElementById("profileAvatar").value.trim()
        }
      });

      currentUser = result.user;
      updateNavigation();
      document.getElementById("profileMessage").textContent =
        result.message;
    }, "profileMessage");
  });

document.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;

  const target = event.target.closest(
    "[data-page], [data-open-idea], [data-vote-idea], [data-edit-idea], " +
    "[data-withdraw-idea], [data-approve-idea], [data-reject-idea], " +
    "[data-toggle-feature], [data-unpublish-idea], [data-archive-idea], " +
    "[data-restore-idea], [data-delete-comment]"
  );

  if (!target) return;

  if (target.matches("[data-page]")) {
    showPage(target.dataset.page);
    return;
  }

  if (target.matches("[data-open-idea]")) {
    selectedIdeaId = target.dataset.openIdea;
    showPage("details");
    return;
  }

  if (target.matches("[data-vote-idea]")) {
    void safely(() => toggleVote(target.dataset.voteIdea));
    return;
  }

  if (target.matches("[data-edit-idea]")) {
    void safely(() => editOwnIdea(target.dataset.editIdea));
    return;
  }

  if (target.matches("[data-withdraw-idea]")) {
    void safely(() => withdrawOwnIdea(target.dataset.withdrawIdea));
    return;
  }

  if (target.matches("[data-approve-idea]")) {
    void safely(() => moderateIdea(target.dataset.approveIdea, "approve"));
    return;
  }

  if (target.matches("[data-reject-idea]")) {
    const reason = prompt("Enter the rejection reason:");
    if (reason === null) return;

    void safely(() => moderateIdea(
      target.dataset.rejectIdea,
      "reject",
      reason
    ));
    return;
  }

  if (target.matches("[data-toggle-feature]")) {
    void safely(() => moderateIdea(
      target.dataset.toggleFeature,
      "toggle-feature"
    ));
    return;
  }

  if (target.matches("[data-unpublish-idea]")) {
    void safely(() => moderateIdea(
      target.dataset.unpublishIdea,
      "unpublish"
    ));
    return;
  }

  if (target.matches("[data-archive-idea]")) {
    void safely(() => moderateIdea(
      target.dataset.archiveIdea,
      "archive"
    ));
    return;
  }

  if (target.matches("[data-restore-idea]")) {
    void safely(() => moderateIdea(
      target.dataset.restoreIdea,
      "restore"
    ));
    return;
  }

  if (target.matches("[data-delete-comment]")) {
    void safely(() => deleteComment(
      target.dataset.ideaId,
      target.dataset.deleteComment
    ));
  }
});

document.addEventListener("submit", event => {
  if (event.target.id !== "commentForm") return;

  event.preventDefault();

  void safely(async () => {
    if (!currentUser) {
      showPage("login");
      throw new Error("Please log in to post a comment.");
    }

    const result = await apiRequest(
      `/api/ideas/${encodeURIComponent(selectedIdeaId)}/comments`,
      {
        method: "POST",
        body: {
          content: document.getElementById("commentText").value.trim()
        }
      }
    );

    await reloadAndRender();
    const commentMessage = document.getElementById("commentMessage");
    if (commentMessage) commentMessage.textContent = result.message;
  }, "commentMessage");
});

document.getElementById("searchInput")
  .addEventListener("input", renderFeed);
document.getElementById("categoryFilter")
  .addEventListener("change", renderFeed);
document.getElementById("sortSelect")
  .addEventListener("change", renderFeed);

async function initialize() {
  try {
    const session = await apiRequest("/api/auth/me");
    currentUser = session.user;
    await loadIdeas();
    updateNavigation();
    showPage("feed");
  } catch (error) {
    currentUser = null;
    ideas = [];
    updateNavigation();
    showPage("feed");
    showNotice(`Could not load IdeaHub data: ${error.message}`, true);
  }
}

void initialize();
