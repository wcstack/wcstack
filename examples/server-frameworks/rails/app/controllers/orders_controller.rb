class OrdersController < ApplicationController
  def new
    @order = Order.new
  end

  def create
    @order = Order.new(params.permit(:name, quantities: {}))
    return render :new, status: :unprocessable_content if @order.invalid?

    session[:orders] = [ @order.to_h(id: (orders.dig(0, "id") || 0) + 1), *orders ].first(10)
    redirect_to orders_path, status: :see_other
  end

  def index
    @orders = orders.map { |order| order.merge(url: order_path(order["id"])) }
  end

  def update
    order = orders.find { |order| order["id"] == params[:id].to_i }
    return render json: { message: "No such order." }, status: :not_found unless order

    collected = params[:collected]
    return render json: { message: "collected must be true or false." }, status: :unprocessable_content unless collected.in?([ true, false ])

    order["collected"] = collected
    session[:orders] = orders
    render json: { id: order["id"], collected: }
  end

  private

  def orders
    session[:orders] ||= []
  end
end
