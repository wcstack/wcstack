class Order
  include ActiveModel::Model

  MENU = [
    { id: "ethiopia", name: "Ethiopia Yirgacheffe", price: 1380, stock: 5 },
    { id: "brazil", name: "Brazil Santos", price: 980, stock: 8 },
    { id: "decaf", name: "Decaf Colombia", price: 1200, stock: 3 }
  ].freeze

  attr_reader :name
  attr_accessor :quantities

  validates :name, presence: { message: "Enter your name." }, length: { maximum: 50, message: "Enter your name in 50 characters or fewer." }
  validate :quantities_in_stock

  def name=(value)
    @name = value.to_s.strip
  end

  # The products with the quantities as entered: what the page shows and what its state starts with.
  def items
    MENU.map do |item|
      quantity = Integer((quantities || {})[item[:id]].presence || 0, exception: false) || -1
      item.merge(quantity:, subtotal: item[:price] * quantity)
    end
  end

  # The price is the server's: the total the page showed is not sent.
  def total = items.sum { _1[:subtotal] }

  def to_h(id:)
    summary = items.select { _1[:quantity].positive? }.map { "#{_1[:quantity]} × #{_1[:name]}" }.join(", ")
    { "id" => id, "name" => name, "summary" => summary, "total" => total, "collected" => false }
  end

  private

  def quantities_in_stock
    if items.any? { !_1[:quantity].between?(0, _1[:stock]) }
      errors.add(:base, "Choose a quantity we have in stock.")
    elsif items.all? { _1[:quantity].zero? }
      errors.add(:base, "Choose at least one bag.")
    end
  end
end
