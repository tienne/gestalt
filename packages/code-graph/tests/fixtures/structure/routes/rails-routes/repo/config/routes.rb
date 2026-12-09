Rails.application.routes.draw do
  root "home#index"
  get "about", to: "pages#about", as: :about

  concern :commentable do
    resources :comments, only: [:index, :create]
  end

  resources :photos, except: [:destroy], concerns: :commentable do
    member do
      get :preview
    end
    collection do
      get :search
    end
  end

  resource :profile, only: [:show, :update]

  namespace :admin do
    resources :users, only: %i[index show]
  end

  scope "/api", module: "api", as: "api" do
    resources :sheep, only: [:index]
  end

  if Rails.env.development?
    mount LetterOpenerWeb::Engine, at: "/letter_opener"
  end

  draw :billing
  direct :homepage do
    "https://example.com"
  end
end
