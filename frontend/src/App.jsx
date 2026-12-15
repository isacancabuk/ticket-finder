import { createBrowserRouter, RouterProvider } from "react-router-dom";
import CrmPage from "./CrmPage";
import AppLayout from "./Shared/AppLayout";
import { PrimaryLayout } from "./Primary/PrimaryLayout";
import SecondaryLayout from "./Secondary/SecondaryLayout";
import PricingPage from "./Pricing/PricingPage";
import EventPrepPage from "./EventPrep/EventPrepPage";
import { apiFetch } from "./api";

// Loader: fetch all queries from backend
async function rootLoader() {
  const res = await apiFetch("/queries");
  if (!res.ok) throw new Response("Failed to load queries", { status: res.status });
  return res.json();
}

// Action: handles create, stop, resume, delete, edit
async function rootAction({ request }) {
  const formData = await request.formData();
  const intent = formData.get("_action");

  if (intent === "create") {
    const body = {
      url: formData.get("url"),
      section: formData.get("section") || "",
      minSeats: formData.get("minSeats") || "1",
      maxPrice: formData.get("maxPrice") || "",
      salePrice: formData.get("salePrice") || "",
      salePriceCurrency: formData.get("salePriceCurrency") || "EUR",
      orderNo: formData.get("orderNo"),
      saleSite: formData.get("saleSite") || "",
      description: formData.get("description") || "",
      gogoPrice: formData.get("gogoPrice") || "",
      tixPrice: formData.get("tixPrice") || "",
      seanceId: formData.get("seanceId") || "",
      seanceDate: formData.get("seanceDate") || "",
      priority: formData.get("priority") || "5",
    };

    const res = await apiFetch("/queries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Unknown error" }));
      return { error: err.error || "Failed to create query" };
    }

    return { ok: true, created: true };
  }

  if (intent === "stop") {
    const id = formData.get("queryId");
    const res = await apiFetch(`/queries/${id}/stop`, { method: "PATCH" });
    if (res.status === 401) return { error: "Bu işlem için giriş yapmanız gerekiyor" };
    return { ok: true };
  }

  if (intent === "resume") {
    const id = formData.get("queryId");
    const res = await apiFetch(`/queries/${id}/resume`, { method: "PATCH" });
    if (res.status === 401) return { error: "Bu işlem için giriş yapmanız gerekiyor" };
    return { ok: true };
  }

  if (intent === "delete") {
    const id = formData.get("queryId");
    const res = await apiFetch(`/queries/${id}`, { method: "DELETE" });
    if (res.status === 401) return { error: "Bu işlem için giriş yapmanız gerekiyor" };
    return { ok: true, deleted: true };
  }

  if (intent === "purchase") {
    const id = formData.get("queryId");
    const res = await apiFetch(`/queries/${id}/purchase`, { method: "PATCH" });
    if (res.status === 401) return { error: "Bu işlem için giriş yapmanız gerekiyor" };
    return { ok: true };
  }

  if (intent === "edit") {
    const id = formData.get("queryId");
    const body = {
      section: formData.get("section"),
      minSeats: formData.get("minSeats") || "1",
      maxPrice: formData.get("maxPrice"),
      salePrice: formData.get("salePrice"),
      salePriceCurrency: formData.get("salePriceCurrency"),
      orderNo: formData.get("orderNo"),
      saleSite: formData.get("saleSite"),
      description: formData.get("description"),
      priority: formData.get("priority"),
    };

    if (formData.has("seanceId")) {
      body.seanceId = formData.get("seanceId");
    }
    if (formData.has("seanceDate")) {
      body.seanceDate = formData.get("seanceDate");
    }

    const res = await apiFetch(`/queries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Unknown error" }));
      return { error: err.error || "Failed to edit query" };
    }
    
    return { ok: true, edited: true };
  }

  return { error: "Unknown action" };
}

const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { path: "/crm", element: <CrmPage /> },
      {
        path: "/",
        element: <PrimaryLayout />,
        loader: rootLoader,
        action: rootAction,
      },
      {
        path: "/secondary",
        element: <SecondaryLayout />,
      },
      {
        path: "/pricing",
        element: <PricingPage />,
      },
      {
        path: "/event-prep",
        element: <EventPrepPage />,
      },
    ],
  },
]);

function App() {
  return <RouterProvider router={router} />;
}

export default App;
