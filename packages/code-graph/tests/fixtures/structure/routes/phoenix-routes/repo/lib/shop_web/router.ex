defmodule ShopWeb.Router do
  use ShopWeb, :router

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
  end

  pipeline :api do
    plug :accepts, ["json"]
  end

  scope "/", ShopWeb do
    pipe_through :browser

    get "/", PageController, :home
    resources "/products", ProductController, only: [:index, :show] do
      resources "/reviews", ReviewController, only: [:create]
    end

    live_session :default do
      live "/cart", CartLive, :index
    end
  end

  scope "/api", ShopWeb.Api, as: :api do
    pipe_through :api
    resources "/orders", OrderController, except: [:new, :edit]
    resources "/account", AccountController, singleton: true, only: [:show]
  end

  forward "/health", ShopWeb.HealthPlug
  some_macro :unknown
end
