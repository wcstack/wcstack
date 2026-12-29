from django import forms

from .menu import MENU


class OrderForm(forms.Form):
    name = forms.CharField(
        max_length=50,
        error_messages={
            "required": "Enter your name, in 50 characters or fewer.",
            "max_length": "Enter your name, in 50 characters or fewer.",
        },
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        for item in MENU:
            message = f"Choose from 0 to {item['stock']} bags of {item['name']}."
            self.fields[f"quantity_{item['id']}"] = forms.IntegerField(
                min_value=0,
                max_value=item["stock"],
                required=False,
                error_messages={"invalid": message, "min_value": message, "max_value": message},
            )

    def clean(self):
        data = super().clean()
        if not self.errors and not any(data[f"quantity_{item['id']}"] for item in MENU):
            raise forms.ValidationError("Choose at least one bag.")
        return data

    def items(self):
        """The products with the quantities as entered: what the page shows and what its state starts with."""
        rows = []
        for item in MENU:
            entered = str(self[f"quantity_{item['id']}"].value() or "")
            quantity = int(entered) if entered.isdecimal() else 0
            rows.append({**item, "quantity": quantity, "subtotal": item["price"] * quantity})
        return rows
